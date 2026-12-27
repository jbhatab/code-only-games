// The camera: everything between the lit scene and the screen.
// Scene pass (HDR, multisampled on desktop) -> ambient occlusion from depth (half res) -> ray marched air: the
// torch beam through its own shadow map, moonlight shafts through the windows through the moon's shadow map, lightning
// (half res) -> reflections on wet and polished floors (half res) -> combine -> bloom chain -> final: motion blur, depth
// of field, fringing, filmic tone curve, grade, vignette, hiding views, grain and dither.
import * as THREE from 'three';
import { G } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { solidCell, ci, propBlock, inGrid, idx } from './world.js';
import { U } from './materials.js';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const COMMON = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec2 uFull;
uniform float uFrame;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 viewPos(vec2 uv, float d){ vec4 c = vec4(uv*2.0 - 1.0, d*2.0 - 1.0, 1.0); vec4 v = uInvProj * c; return v.xyz / v.w; }
vec3 VP(vec2 uv){ return viewPos(uv, texture2D(tDepth, uv).r); }
`;

// ---------------------------------------------------------------- ambient occlusion
const AO_FRAG = COMMON + /* glsl */`
uniform mat4 uProj;
uniform float uRadius, uStrength;
vec2 snapUV(vec2 uv){ return (floor(uv * uFull) + 0.5) / uFull; }
void main(){
  // every depth read is taken at a texel centre and rebuilt at that same spot: reading a depth at one place and
  // placing it at another tilts flat surfaces a little, row by row, and a ceiling seen at a slant came out striped
  vec2 uv0 = snapUV(vUv);
  float d = texture2D(tDepth, uv0).r;
  if (d >= 0.99999) { gl_FragColor = vec4(1.0, 1000.0, 0.0, 1.0); return; }
  vec3 P = viewPos(uv0, d);
  vec2 px = 1.0 / uFull;
  vec3 Pr = VP(uv0 + vec2(px.x, 0.0)), Pl = VP(uv0 - vec2(px.x, 0.0));
  vec3 Pu = VP(uv0 + vec2(0.0, px.y)), Pd = VP(uv0 - vec2(0.0, px.y));
  vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
  vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
  vec3 N = normalize(cross(dx, dy));
  float pr = uRadius * uProj[1][1] * 0.5 / max(0.1, -P.z);
  pr = clamp(pr, 3.0 / uFull.y, 0.12);
  float noise = ign(gl_FragCoord.xy);
  float rot = noise * 6.2831853 + uFrame * 0.7;
  float occ = 0.0;
  float aspect = uFull.y / uFull.x;
  const int DIRS = 6;
  const int STEPS = 5;
  for (int i = 0; i < DIRS; i++) {
    float a = rot + float(i) * (6.2831853 / float(DIRS));
    vec2 dir = vec2(cos(a) * aspect, sin(a));
    for (int j = 0; j < STEPS; j++) {
      float t = (float(j) + fract(noise * 7.0 + float(i) * 0.37)) / float(STEPS);
      vec2 uv2 = snapUV(uv0 + dir * pr * (0.08 + t * t));
      vec3 Q = VP(uv2);
      vec3 V = Q - P;
      float l2 = dot(V, V);
      float c = dot(V, N) * inversesqrt(l2 + 1e-6);
      occ += max(c - 0.12, 0.0) * clamp(1.0 - l2 / (uRadius * uRadius), 0.0, 1.0);
    }
  }
  float ao = 1.0 - occ / float(DIRS * STEPS) * uStrength;
  gl_FragColor = vec4(clamp(ao, 0.0, 1.0), -P.z, 0.0, 1.0);
}`;

// depth aware blur of a half res buffer whose alpha (or .g for AO) holds linear depth
const BLUR_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform float uIsAO;
void main(){
  vec4 c0 = texture2D(tIn, vUv);
  float z0 = uIsAO > 0.5 ? c0.g : c0.a;
  // the depth slope along the blur, so a surface seen at a grazing angle (a ceiling, a long floor) still blurs along
  // itself instead of only across, which left the noise in stripes; real depth edges still stop it
  vec4 cp = texture2D(tIn, vUv + uDir * uTexel * 1.5), cm = texture2D(tIn, vUv - uDir * uTexel * 1.5);
  float zp = uIsAO > 0.5 ? cp.g : cp.a, zm = uIsAO > 0.5 ? cm.g : cm.a;
  float sl = abs(zp - z0) < abs(z0 - zm) ? zp - z0 : z0 - zm;
  if (abs(zp - 2.0 * z0 + zm) > 0.25 * abs(sl) + 0.02 * z0) sl = 0.0;
  vec4 sum = vec4(0.0); float wsum = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec4 c = texture2D(tIn, vUv + uDir * uTexel * float(i) * 1.5);
    float z = uIsAO > 0.5 ? c.g : c.a;
    float w = exp(-float(i * i) * 0.09) * exp(-abs(z - z0 - sl * float(i)) / (0.03 * z0 + 0.02) );
    sum += c * w; wsum += w;
  }
  vec4 o = sum / wsum;
  if (uIsAO > 0.5) o.g = z0; else o.a = z0;
  gl_FragColor = o;
}`;

// ---------------------------------------------------------------- the air
const VOL_FRAG = COMMON + /* glsl */`
uniform sampler2D tNoise;
uniform float uTime, uSteps, uFog;
uniform vec3 uLightPos, uLightDir, uLightCol;
uniform float uCosOuter, uCosInner, uFlash, uAngle;
uniform sampler2DShadow uFlashShadow;
uniform mat4 uFlashShadowM;
uniform float uFlashShadowOn;
uniform sampler2DShadow uMoonShadow;
uniform mat4 uMoonShadowM;
uniform float uMoonShadowOn;
uniform vec4 uWA[4]; uniform vec4 uWB[4]; uniform vec4 uWC[4]; uniform vec4 uWR[4];
uniform float uWinN;
uniform vec3 uStorm;
uniform float uMoon, uLightning, uRoomH, uFlashScat, uMoonScat;
uniform vec3 uAmb;
float hg(float c, float g){ float g2 = g*g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0*g*c, 1.5)); }
float winPatch(int k, vec3 p){
  vec4 A = uWA[k]; vec4 B = uWB[k]; vec4 C = uWC[k];
  vec3 Lw = C.xyz;
  bool xPlane = A.x < 1.0;
  float pc = xPlane ? p.x : p.z;
  float lc = xPlane ? Lw.x : Lw.z;
  float t = (A.y - pc) / lc;
  if (t <= 0.0) return 0.0;
  vec3 hit = p + Lw * t;
  float along = xPlane ? hit.z : hit.x;
  float soft = 0.03 + t * 0.012;
  float inX = smoothstep(A.z - soft, A.z + soft, along) * smoothstep(A.w + soft, A.w - soft, along);
  float inY = smoothstep(B.x - soft, B.x + soft, hit.y) * smoothstep(B.y + soft, B.y - soft, hit.y);
  float pw = (A.w - A.z) / B.w;
  float fx = fract((along - A.z) / pw);
  float bars = smoothstep(0.0, 0.05 + t * 0.012, min(fx, 1.0 - fx) * pw);
  float fy = fract((hit.y - B.x) / 0.62);
  bars *= smoothstep(0.0, 0.035 + t * 0.01, min(fy, 1.0 - fy) * 0.62);
  return inX * inY * bars * C.w;
}
void main(){
  float d = texture2D(tDepth, vUv).r;
  vec3 vp = viewPos(vUv, d);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec3 ray = wp - uCamPos;
  float dist = length(ray);
  vec3 rd = ray / dist;
  float maxD = min(dist, 24.0);
  float stepLen = maxD / uSteps;
  float jit = ign(gl_FragCoord.xy + vec2(uFrame * 5.588, uFrame * 3.17));
  vec3 acc = vec3(0.0);
  float trans = 1.0;
  float phF = 0.0;
  float cosF = 0.0;
  for (int i = 0; i < 40; i++) {
    if (float(i) >= uSteps) break;
    float t = (float(i) + jit) * stepLen;
    vec3 p = uCamPos + rd * t;
    float n1 = textureLod(tNoise, p.xz * 0.21 + vec2(p.y * 0.13, uTime * 0.006), 0.0).g;
    float n2 = textureLod(tNoise, p.zy * 0.47 + vec2(uTime * 0.011, p.x * 0.09), 0.0).b;
    float n = n1 * 0.65 + n2 * 0.35;
    float dens = uFog * (0.25 + 1.6 * n * n * n + 0.2 * smoothstep(1.2, 0.0, p.y));
    vec3 L = uAmb;
    // the torch
    if (uFlash > 0.0) {
      vec3 dl = p - uLightPos; float dd = length(dl); vec3 ldir = dl / dd;
      float ca = dot(ldir, uLightDir);
      float cone = smoothstep(uCosOuter, uCosInner, ca);
      if (cone > 0.001) {
        // the same profile as the torch's cookie: a hot core, a corona and a dim spill, so the beam in the dust has a
        // bright heart
        float rr = acos(clamp(ca, -1.0, 1.0)) / uAngle;
        cone *= (exp(-rr * rr * 30.0) * 1.6 + exp(-rr * rr * 5.0) * 0.45 + 0.14) * 1.1;
        float vis = 1.0;
        if (uFlashShadowOn > 0.5) {
          vec4 sc = uFlashShadowM * vec4(p, 1.0); sc.xyz /= sc.w;
          if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) vis = texture(uFlashShadow, vec3(sc.xy, sc.z - 0.0008));
        }
        float ph = mix(0.0796, hg(dot(ldir, -rd), -0.25), 0.5);
        L += uLightCol * uFlash * uFlashScat * cone * vis * ph / (dd * dd + 0.25) * smoothstep(0.2, 1.2, t);
      }
    }
    // moonlight through the windows of this room
    if (uWinN > 0.5 && p.y < uRoomH) {
      float wsum = 0.0; vec3 Lw = vec3(0.0, 1.0, 0.0);
      for (int k = 0; k < 4; k++) {
        if (float(k) >= uWinN) break;
        vec4 R = uWR[k];
        if (p.x < R.x || p.x > R.z || p.z < R.y || p.z > R.w) continue;
        wsum += winPatch(k, p);
        Lw = uWC[k].xyz;
      }
      if (wsum > 0.001) {
        float vis = 1.0;
        if (uMoonShadowOn > 0.5) {
          vec4 sc = uMoonShadowM * vec4(p, 1.0); sc.xyz /= sc.w;
          if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) vis = texture(uMoonShadow, vec3(sc.xy, sc.z - 0.0006));
        }
        float ph = mix(0.0796, hg(dot(Lw, rd), 0.55), 0.8);
        L += uStorm * wsum * vis * (uMoon + uLightning * 9.0) * ph * uMoonScat;
      }
    }
    acc += trans * dens * L * stepLen;
    trans *= exp(-dens * 0.6 * stepLen);
  }
  gl_FragColor = vec4(acc, -vp.z);
}`;

// ---------------------------------------------------------------- floor reflections
const SSR_FRAG = COMMON + /* glsl */`
uniform sampler2D tColor;
uniform sampler2D tGloss;
uniform sampler2D tNoise;
uniform mat4 uProj, uView;
uniform vec2 uWorld;
uniform float uTime;
void main(){
  gl_FragColor = vec4(0.0);
  float d = texture2D(tDepth, vUv).r;
  if (d >= 0.99999) return;
  vec3 P = viewPos(vUv, d);
  vec3 wp = (uCamWorld * vec4(P, 1.0)).xyz;
  if (wp.y > 0.03) { gl_FragColor.a = -P.z; return; }
  vec4 gl = texture2D(tGloss, wp.xz / uWorld);
  float gloss = gl.r;          // how mirror like
  float rough = gl.g;          // how blurred
  if (gloss < 0.02) { gl_FragColor.a = -P.z; return; }
  // rain dripping from the ceiling rings the puddles
  vec2 rp = wp.xz * 3.0; vec2 cell = floor(rp); vec2 f = fract(rp) - 0.5;
  float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  float ph = fract(uTime * 0.35 + h);
  float r = length(f - (vec2(fract(h * 13.1), fract(h * 7.7)) - 0.5) * 0.5);
  float ring = sin((r - ph * 0.45) * 60.0) * exp(-ph * 4.0) * smoothstep(0.45, 0.0, abs(r - ph * 0.45) * 4.0);
  vec2 g = (f / max(r, 0.01)) * ring * 0.05 * gl.b;
  float j1 = ign(gl_FragCoord.xy + uFrame * 3.1), j2 = ign(gl_FragCoord.yx * 1.7 + uFrame * 1.3);
  g += (vec2(j1, j2) - 0.5) * rough * 0.35;
  vec3 Nw = normalize(vec3(g.x, 1.0, g.y));
  vec3 N = normalize(mat3(uView) * Nw);
  vec3 V = normalize(P);
  vec3 R = reflect(V, N);
  if (R.z > 0.35) { gl_FragColor.a = -P.z; return; }
  float fres = 0.04 + 0.96 * pow(1.0 - max(0.0, dot(-V, N)), 5.0);
  vec3 p = P + N * 0.01;
  float stepL = 0.08 + 0.02 * -P.z;
  vec2 hitUV = vec2(-1.0);
  float jit = j1;
  vec3 prev = p;
  for (int i = 0; i < 28; i++) {
    vec3 q = p + R * stepL * (float(i) + jit);
    stepL *= 1.06;
    vec4 c = uProj * vec4(q, 1.0);
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float sz = VP(uv).z;
    float diff = sz - q.z;
    if (diff > 0.0 && diff < 0.25 + stepL * 1.5) {
      // refine
      vec3 a = prev, b = q;
      for (int k = 0; k < 5; k++) {
        vec3 m = (a + b) * 0.5;
        vec4 mc = uProj * vec4(m, 1.0); vec2 muv = mc.xy / mc.w * 0.5 + 0.5;
        if (VP(muv).z - m.z > 0.0) b = m; else a = m;
      }
      vec4 bc = uProj * vec4(b, 1.0);
      hitUV = bc.xy / bc.w * 0.5 + 0.5;
      break;
    }
    prev = q;
  }
  if (hitUV.x < 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, -P.z); return; }
  vec2 e = smoothstep(0.0, 0.08, hitUV) * smoothstep(1.0, 0.92, hitUV);
  float fade = e.x * e.y * smoothstep(0.35, 0.0, R.z);
  vec3 col = texture2D(tColor, hitUV).rgb;
  gl_FragColor = vec4(col * fade * fres * gloss, -P.z);
}`;

// ---------------------------------------------------------------- combine: AO, reflections and the air onto the scene
const COMB_FRAG = COMMON + /* glsl */`
uniform sampler2D tColor, tAO, tVol, tSSR;
uniform vec2 uHalf, uHalfV;
uniform float uAOStr, uUseAO, uUseSSR, uExt;
uniform vec3 uHaze;
// depth aware upsample from a half res buffer: weight the four nearest texels by how close their depth is
vec4 up(sampler2D t, float z, int zc, vec2 size){
  vec2 p = vUv * size - 0.5; vec2 b = floor(p); vec2 f = p - b;
  vec4 s = vec4(0.0); float ws = 0.0;
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    vec2 o = vec2(float(i), float(j));
    vec4 c = texture2D(t, (b + o + 0.5) / size);
    float cz = zc == 1 ? c.g : c.a;
    float w = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) + 0.001;
    w *= 1.0 / (0.0005 + abs(cz - z) / z);
    s += c * w; ws += w;
  }
  return s / ws;
}
void main(){
  vec3 col = texture2D(tColor, vUv).rgb;
  float d = texture2D(tDepth, vUv).r;
  vec3 vp = viewPos(vUv, d);
  float z = -vp.z;
  if (uUseAO > 0.5) { float ao = up(tAO, z, 1, uHalf).r; col *= mix(1.0, ao, uAOStr); }
  if (uUseSSR > 0.5) col += up(tSSR, z, 0, uHalf).rgb;
  vec4 v = up(tVol, z, 0, uHalfV);
  float dist = length(vp);
  float T = exp(-min(dist, 40.0) * uExt);
  col = col * T + uHaze * (1.0 - T) + v.rgb;
  gl_FragColor = vec4(col, z);
}`;

// ---------------------------------------------------------------- bloom
const DOWN_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn; uniform vec2 uTexel; uniform float uFirst; uniform float uThresh;
vec3 S(vec2 o){ return texture2D(tIn, vUv + o * uTexel).rgb; }
void main(){
  vec3 a = S(vec2(-1.0, -1.0)), b = S(vec2(1.0, -1.0)), c = S(vec2(-1.0, 1.0)), dd = S(vec2(1.0, 1.0));
  vec3 e = S(vec2(-2.0, 0.0)), f = S(vec2(2.0, 0.0)), g = S(vec2(0.0, -2.0)), h = S(vec2(0.0, 2.0)), m = S(vec2(0.0));
  vec3 o = (a + b + c + dd) * 0.125 + m * 0.125 + (e + f + g + h) * 0.0625 + (S(vec2(-2.0,-2.0)) + S(vec2(2.0,-2.0)) + S(vec2(-2.0,2.0)) + S(vec2(2.0,2.0))) * 0.03125;
  if (uFirst > 0.5) {
    float l = max(o.r, max(o.g, o.b));
    float k = max(0.0, l - uThresh); k = k * k / (l * 0.5 + 0.0001 + k);
    o *= k / max(l, 1e-4);
    o = min(o, vec3(40.0));
  }
  gl_FragColor = vec4(o, 1.0);
}`;
const UP_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn; uniform sampler2D tBase; uniform vec2 uTexel; uniform float uMix;
void main(){
  vec3 s = vec3(0.0);
  s += texture2D(tIn, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
  s += texture2D(tIn, vUv + vec2( 0.0, -1.0) * uTexel).rgb * 2.0;
  s += texture2D(tIn, vUv + vec2( 1.0, -1.0) * uTexel).rgb;
  s += texture2D(tIn, vUv + vec2(-1.0,  0.0) * uTexel).rgb * 2.0;
  s += texture2D(tIn, vUv).rgb * 4.0;
  s += texture2D(tIn, vUv + vec2( 1.0,  0.0) * uTexel).rgb * 2.0;
  s += texture2D(tIn, vUv + vec2(-1.0,  1.0) * uTexel).rgb;
  s += texture2D(tIn, vUv + vec2( 0.0,  1.0) * uTexel).rgb * 2.0;
  s += texture2D(tIn, vUv + vec2( 1.0,  1.0) * uTexel).rgb;
  gl_FragColor = vec4(texture2D(tBase, vUv).rgb + s / 16.0 * uMix, 1.0);
}`;

// ---------------------------------------------------------------- final
const FINAL_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tComb, tBloom, tNoise;
uniform mat4 uInvProj, uCamWorld, uPrevVP;
uniform vec2 uRes;
uniform float uTime, uFrame;
uniform float uExposure, uFade, uFear, uGrain, uBloom, uMB, uFocus, uAperture, uCA;
uniform float uHide, uHideAmt, uHideOpen;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 acesHill(vec3 color){
  const mat3 ACESInputMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color = ACESInputMat * color; color = RRTAndODTFit(color); color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c){ return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }
void main(){
  vec2 uv = vUv;
  vec2 cc = uv - 0.5;
  vec4 c0 = texture2D(tComb, uv);
  float z = c0.a;
  // camera motion blur: where was this point on the last frame
  vec4 vpos = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vpos /= vpos.w;
  vec3 vdir = normalize(vpos.xyz);
  vec3 vp = vdir * (z / max(1e-4, -vdir.z));
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  vec4 pc = uPrevVP * vec4(wp, 1.0);
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
  vec2 vel = (uv - puv) * uMB;
  float vl = length(vel * uRes);
  if (vl > 18.0) vel *= 18.0 / vl;
  // depth of field: circle of confusion in pixels
  float coc = uAperture * abs(z - uFocus) / max(z, 0.05) * uRes.y / 1080.0;
  coc = min(coc, 10.0 * uRes.y / 1080.0);
  vec3 col;
  float j = ign(gl_FragCoord.xy + uFrame * 1.618);
  if (coc > 0.8) {
    vec3 s = vec3(0.0); float ws = 0.0;
    for (int i = 0; i < 20; i++) {
      float r = sqrt((float(i) + 0.5) / 20.0) * coc;
      float a = float(i) * 2.39996 + j * 6.2831;
      vec2 o = vec2(cos(a), sin(a)) * r / uRes;
      vec4 t = texture2D(tComb, uv + o);
      float tc = uAperture * abs(t.a - uFocus) / max(t.a, 0.05) * uRes.y / 1080.0;
      float w = t.a < z ? smoothstep(r - 1.0, r + 1.0, tc) : 1.0;
      s += t.rgb * w; ws += w;
    }
    col = s / max(ws, 1e-3);
  } else if (vl > 1.0) {
    vec3 s = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float t = (float(i) + j) / 8.0 - 0.5;
      s += texture2D(tComb, uv - vel * t).rgb;
    }
    col = s / 8.0;
  } else col = c0.rgb;
  // fringing toward the corners
  float r2 = dot(cc, cc);
  vec2 off = cc * r2 * uCA;
  col.r = mix(col.r, texture2D(tComb, uv - off).r, 0.85);
  col.b = mix(col.b, texture2D(tComb, uv + off).b, 0.85);
  col += texture2D(tBloom, uv).rgb * uBloom;
  col *= uExposure;

  // hiding: the world through a crack in a wardrobe, a fold of curtain, a slit under a cart
  if (uHideAmt > 0.001) {
    vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    float view = 1.0;
    vec3 near = vec3(0.0);
    if (uHide < 1.5) {
      float w = 0.035 + uHideOpen * 0.05;
      float edge = abs(q.x + 0.02 * sin(q.y * 3.0));
      view = smoothstep(w, w * 0.45, edge);
      float grain = texture2D(tNoise, vec2(q.x * 0.6, q.y * 0.05) + 0.3).g;
      float spill = exp(-max(edge - w, 0.0) * 30.0);
      near = vec3(0.016, 0.010, 0.006) * (0.4 + grain) + vec3(0.06, 0.045, 0.03) * spill * (0.3 + uExposure * 0.1);
      float sl = step(0.28, q.y) * step(q.y, 0.46) * step(0.5, fract(q.y * 26.0));
      view = max(view, sl * 0.55 * smoothstep(0.42, 0.3, abs(q.x)));
    } else if (uHide < 2.5) {
      float fold = sin(q.x * 22.0 + sin(q.y * 2.0) * 0.8) * 0.5 + 0.5;
      float x = uv.x + 0.012 * sin(uv.y * 9.0);
      float l = 0.26 - uHideOpen * 0.08, r = 0.84 + uHideOpen * 0.06;
      view = smoothstep(l - 0.03, l + 0.025, x) * smoothstep(r + 0.03, r - 0.025, x);
      near = vec3(0.03, 0.012, 0.012) * (0.3 + fold * 0.9) * (0.6 + 0.4 * smoothstep(-0.5, 0.5, q.y));
    } else {
      float top = 0.06 + uHideOpen * 0.05, bot = -0.16;
      view = smoothstep(top + 0.02, top - 0.03, q.y) * smoothstep(bot - 0.03, bot + 0.02, q.y);
      float slat = step(0.5, fract(q.x * 5.0));
      near = q.y > 0.0 ? vec3(0.02, 0.018, 0.016) * (0.6 + slat * 0.3) : vec3(0.012, 0.009, 0.007);
    }
    col = mix(col, mix(near, col, view), uHideAmt);
  }
  // fear drains colour
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), uFear * 0.45);
  // contrast about mid grey before the curve: the darkest tones sink a little, the lit ones open up, so a frame reads
  // as a clear light on readable shapes instead of an even murk
  // night film: the shadows are lifted toward the eye's own night gain before the curve, so a dark room still shows
  // its walls, its doors and what stands in it, while the lit parts keep their contrast
  float lumN = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= 1.0 + 1.25 / (1.0 + lumN / 0.01);
  col = 0.18 * pow(max(col, vec3(0.0)) / 0.18, vec3(1.08)) * 1.24;
  col = acesHill(col * 1.1);
  // grade: cold shadows, a little warmth kept in the highlights, gentle contrast
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, col * vec3(0.92, 1.0, 1.1), smoothstep(0.25, 0.0, lum) * 0.5);
  col = mix(col, col * vec3(1.04, 1.0, 0.95), smoothstep(0.35, 0.9, lum) * 0.5);
  float vig = smoothstep(1.0, 0.25, length(cc * vec2(1.0, 0.85)) * (1.0 + uFear * 0.35));
  col *= mix(0.3, 1.0, vig);
  // a film camera at night: the blacks never reach zero, they sit in a deep blue grey where shapes still read
  float lumT = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += vec3(0.0026, 0.0034, 0.0062) * (1.0 - smoothstep(0.0, 0.05, lumT)) * (1.0 - uFade);
  col = toSRGB(col);
  // film grain, stronger in the dark, and a dither so the dark gradients never band
  float g = texture2D(tNoise, gl_FragCoord.xy / 512.0 + vec2(fract(uTime * 7.31), fract(uTime * 3.17))).r;
  float g2 = ign(gl_FragCoord.xy + fract(uTime * 13.7) * 97.0);
  float dark = 1.0 - smoothstep(0.0, 0.6, dot(col, vec3(0.33)));
  col += ((g - 0.5) * 0.6 + (g2 - 0.5) * 0.4) * uGrain * (0.35 + 0.65 * dark);
  col += (ign(gl_FragCoord.xy * 1.37 + 11.0) - 0.5) / 255.0;
  col *= 1.0 - uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

// The eye stops down when the torch is a hand away from something. Ticked with the simulation:
// march the beam through the floor plan, the floor, the ceiling and the hunter, and ease toward
// an exposure that keeps a close hotspot from burning out.
export const EYE = { k: 1, d: 8 };
const _o = { x: 0, y: 0, z: 0 }, _d = { x: 0, y: 0, z: 0 };
function beamDistance(o, dir) {
  let best = 8;
  if (dir.y < -0.02) best = Math.min(best, o.y / -dir.y);
  if (dir.y > 0.02) best = Math.min(best, (3.3 - o.y) / dir.y);
  const reach = H.state === 'found' || H.state === 'caught' ? 1.0 : 0.35;
  const hx = H.x - Math.sin(H.yaw) * reach - o.x, hz = H.z - Math.cos(H.yaw) * reach - o.z;
  const t = hx * dir.x + hz * dir.z;
  if (t > 0 && t < best) {
    const px = hx - dir.x * t, pz = hz - dir.z * t, y = o.y + dir.y * t;
    if (px * px + pz * pz < 0.2 && y > 0 && y < 2.4) best = t;
  }
  if (Math.hypot(dir.x, dir.z) > 0.05) {
    for (let s = 0.15; s < best; s += 0.12) {
      const x = o.x + dir.x * s, z = o.z + dir.z * s, y = o.y + dir.y * s;
      const i = ci(x), j = ci(z);
      if (!inGrid(i, j)) { best = s; break; }
      if (propBlock[idx(i, j)] ? y < 1.0 : solidCell(i, j, false)) { best = s; break; }
    }
  }
  return best;
}
export function eyeTick(dt) {
  const on = P.light && P.battery > 0 && !P.hidden;
  let want = 1;
  if (on) {
    const ay = P.aimYaw ?? P.yaw, ap = P.aimPitch ?? P.pitch;
    _o.x = P.camX; _o.y = P.camY - 0.2; _o.z = P.camZ;
    _d.x = -Math.sin(ay) * Math.cos(ap); _d.y = Math.sin(ap); _d.z = -Math.cos(ay) * Math.cos(ap);
    EYE.d = beamDistance(_o, _d);
    want = Math.min(1, Math.max(0.24, Math.pow(EYE.d / 3.2, 1.4)));
  }
  EYE.k += (want - EYE.k) * (1 - Math.exp(-dt * (want < EYE.k ? 7 : 2.5)));
  EYE.focus = EYE.focus === undefined ? EYE.d : EYE.focus + (EYE.d - EYE.focus) * (1 - Math.exp(-dt * 4));
}

function quadMat(frag, uniforms) {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
}

export class Post {
  constructor(renderer, tier) {
    this.renderer = renderer;
    this.tier = tier;
    this.ultra = tier === 'ultra';
    const half = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.frame = 0;
    this.prevVP = new THREE.Matrix4();
    this.hasPrev = false;
    const noise = U.uGrime.value;
    const base = () => ({ tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() }, uFull: { value: new THREE.Vector2(1, 1) }, uFrame: { value: 0 } });
    this.ao = quadMat(AO_FRAG, { ...base(), uProj: { value: new THREE.Matrix4() }, uRadius: { value: 0.55 }, uStrength: { value: 2.2 } });
    this.blur = quadMat(BLUR_FRAG, { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) }, uIsAO: { value: 0 } });
    this.vol = quadMat(VOL_FRAG, { ...base(), tNoise: { value: noise }, uTime: { value: 0 }, uSteps: { value: this.ultra ? 12 : 10 }, uFog: { value: 0.05 },
      uLightPos: { value: new THREE.Vector3() }, uLightDir: { value: new THREE.Vector3(0, 0, -1) }, uLightCol: { value: new THREE.Color() },
      uCosOuter: { value: 0.86 }, uCosInner: { value: 0.97 }, uFlash: { value: 0 }, uAngle: { value: 0.58 },
      uFlashShadow: { value: null }, uFlashShadowM: { value: new THREE.Matrix4() }, uFlashShadowOn: { value: 0 },
      uMoonShadow: { value: null }, uMoonShadowM: { value: new THREE.Matrix4() }, uMoonShadowOn: { value: 0 },
      uWA: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uWB: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      uWC: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uWR: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      uWinN: { value: 0 }, uStorm: U.uStorm, uMoon: { value: 0 }, uLightning: { value: 0 }, uRoomH: { value: 3 },
      uAmb: { value: new THREE.Vector3() }, uFlashScat: { value: 0.22 }, uMoonScat: { value: 2.5 } });
    this.ssr = quadMat(SSR_FRAG, { ...base(), tColor: { value: null }, tGloss: { value: null }, tNoise: { value: noise },
      uProj: { value: new THREE.Matrix4() }, uView: { value: new THREE.Matrix4() }, uWorld: { value: new THREE.Vector2(63, 35) }, uTime: { value: 0 } });
    this.comb = quadMat(COMB_FRAG, { ...base(), tColor: { value: null }, tAO: { value: null }, tVol: { value: null }, tSSR: { value: null },
      uHalf: { value: new THREE.Vector2() }, uHalfV: { value: new THREE.Vector2() }, uAOStr: { value: 0.85 }, uUseAO: { value: this.ultra ? 1 : 0 }, uUseSSR: { value: this.ultra ? 1 : 0 },
      uExt: { value: 0.02 }, uHaze: { value: new THREE.Vector3(0.0012, 0.0014, 0.002) } });
    this.down = quadMat(DOWN_FRAG, { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 }, uThresh: { value: 0.9 } });
    this.up = quadMat(UP_FRAG, { tIn: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 1 } });
    this.final = quadMat(FINAL_FRAG, { tComb: { value: null }, tBloom: { value: null }, tNoise: { value: noise },
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() },
      uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uFrame: { value: 0 },
      uExposure: { value: 1 }, uFade: { value: 0 }, uFear: { value: 0 }, uGrain: { value: 0.045 }, uBloom: { value: 0.06 },
      uMB: { value: this.ultra ? 0.5 : 0 }, uFocus: { value: 3 }, uAperture: { value: 0 }, uCA: { value: 0.006 },
      uHide: { value: 0 }, uHideAmt: { value: 0 }, uHideOpen: { value: 0 } });
    this.gloss = null;
    this.win = null;
  }

  rt(w, h, opts) {
    return new THREE.WebGLRenderTarget(w, h, Object.assign({ type: this.type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }, opts || {}));
  }

  setSize(w, h, scale) {
    const rw = Math.max(16, Math.round(w * scale)), rh = Math.max(16, Math.round(h * scale));
    const hw = Math.max(8, rw >> 1), hh = Math.max(8, rh >> 1);
    for (const k of ['main', 'aoA', 'aoB', 'volA', 'volB', 'ssrA', 'ssrB', 'combRT']) if (this[k]) { if (this[k].depthTexture) this[k].depthTexture.dispose(); this[k].dispose(); }
    if (this.mips) for (const m of this.mips) { m.a.dispose(); m.b.dispose(); }
    const depth = new THREE.DepthTexture(rw, rh);
    depth.type = THREE.UnsignedIntType;
    this.main = this.rt(rw, rh, { depthBuffer: true, depthTexture: depth, samples: this.ultra ? 4 : 0 });
    this.depth = depth;
    const vs = this.ultra ? 2 : 4;   // the air at half res on desktop, quarter on phones
    this.aoA = this.rt(hw, hh); this.aoB = this.rt(hw, hh);
    this.volA = this.rt(Math.max(8, Math.round(rw / vs)), Math.max(8, Math.round(rh / vs)));
    this.volB = this.rt(this.volA.width, this.volA.height);
    this.ssrA = this.rt(hw, hh); this.ssrB = this.rt(hw, hh);
    this.combRT = this.rt(rw, rh);
    this.mips = [];
    let mw = hw, mh = hh;
    const levels = this.ultra ? 6 : 4;
    for (let i = 0; i < levels; i++) {
      this.mips.push({ a: this.rt(Math.max(2, mw), Math.max(2, mh)), b: this.rt(Math.max(2, mw), Math.max(2, mh)) });
      mw >>= 1; mh >>= 1;
    }
    this.w = rw; this.h = rh;
    this.hasPrev = false;
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  setCommon(u, camera, w, h) {
    if (u.tDepth) u.tDepth.value = this.depth;
    if (u.uInvProj) u.uInvProj.value.copy(camera.projectionMatrixInverse);
    if (u.uCamWorld) u.uCamWorld.value.copy(camera.matrixWorld);
    if (u.uCamPos) u.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    if (u.uFull) u.uFull.value.set(w, h);
    if (u.uFrame) u.uFrame.value = this.frame % 64;
  }

  // ctx: { flash, flashOn, moon (light), moonOn, room, wins: [{A,B,C,R}], roomH, focus, aperture, mb }
  render(scene, camera, ctx) {
    const r = this.renderer;
    const W = this.w, Hh = this.h;
    this.frame++;
    // the scene
    r.setRenderTarget(this.main);
    r.clear();
    r.render(scene, camera);

    const skip = this.skip || {};
    // ambient occlusion
    if (this.ultra && !skip.ao) {
      const a = this.ao.uniforms;
      this.setCommon(a, camera, W, Hh);
      a.uProj.value.copy(camera.projectionMatrix);
      this.pass(this.ao, this.aoA);
      const b = this.blur.uniforms;
      b.uIsAO.value = 1; b.uTexel.value.set(1 / this.aoA.width, 1 / this.aoA.height);
      b.tIn.value = this.aoA.texture; b.uDir.value.set(1, 0); this.pass(this.blur, this.aoB);
      b.tIn.value = this.aoB.texture; b.uDir.value.set(0, 1); this.pass(this.blur, this.aoA);
    }

    // the air
    const v = this.vol.uniforms;
    if (!skip.vol) {
    this.setCommon(v, camera, W, Hh);
    const flash = ctx.flash;
    v.uTime.value = G.time;
    v.uLightPos.value.copy(flash.position);
    v.uLightDir.value.copy(flash.target.position).sub(flash.position).normalize();
    v.uLightCol.value.copy(flash.color);
    v.uCosOuter.value = Math.cos(flash.angle); v.uAngle.value = flash.angle;
    v.uCosInner.value = Math.cos(flash.angle * (1 - flash.penumbra));
    v.uFlash.value = ctx.flashOn ? flash.intensity : 0;
    const fsm = flash.shadow.map;
    v.uFlashShadow.value = fsm ? fsm.depthTexture : null;
    v.uFlashShadowOn.value = fsm && ctx.flashOn ? 1 : 0;
    v.uFlashShadowM.value.copy(flash.shadow.matrix);
    const moon = ctx.moon;
    const msm = moon.shadow.map;
    v.uMoonShadow.value = msm ? msm.depthTexture : null;
    v.uMoonShadowOn.value = msm && ctx.moonOn ? 1 : 0;
    v.uMoonShadowM.value.copy(moon.shadow.matrix);
    const wins = ctx.wins || [];
    v.uWinN.value = Math.min(4, wins.length);
    for (let k = 0; k < 4 && k < wins.length; k++) {
      v.uWA.value[k].copy(wins[k].A); v.uWB.value[k].copy(wins[k].B); v.uWC.value[k].copy(wins[k].C); v.uWR.value[k].copy(wins[k].R);
    }
    v.uRoomH.value = ctx.roomH || 3;
    v.uMoon.value = U.uMoon.value;
    v.uLightning.value = G.lightning;
    const amb = 0.0025 + G.lightning * 0.05 * (ctx.sky || 0);
    v.uAmb.value.set(amb * 0.62, amb * 0.72, amb * 0.95);
    v.uFog.value = ctx.fog ?? 0.05;
    this.pass(this.vol, this.volA);
    {
      const b = this.blur.uniforms;
      b.uIsAO.value = 0; b.uTexel.value.set(1 / this.volA.width, 1 / this.volA.height);
      b.tIn.value = this.volA.texture; b.uDir.value.set(1, 0); this.pass(this.blur, this.volB);
      b.tIn.value = this.volB.texture; b.uDir.value.set(0, 1); this.pass(this.blur, this.volA);
    }
    }

    // floor reflections
    if (this.ultra && this.gloss && !skip.ssr) {
      const s = this.ssr.uniforms;
      this.setCommon(s, camera, W, Hh);
      s.tColor.value = this.main.texture;
      s.tGloss.value = this.gloss;
      s.uProj.value.copy(camera.projectionMatrix);
      s.uView.value.copy(camera.matrixWorldInverse);
      s.uTime.value = G.time;
      this.pass(this.ssr, this.ssrA);
      const b = this.blur.uniforms;
      b.uIsAO.value = 0; b.uTexel.value.set(1 / this.ssrA.width, 1 / this.ssrA.height);
      b.tIn.value = this.ssrA.texture; b.uDir.value.set(1, 0); this.pass(this.blur, this.ssrB);
      b.tIn.value = this.ssrB.texture; b.uDir.value.set(0, 1); this.pass(this.blur, this.ssrA);
    }

    // combine
    const c = this.comb.uniforms;
    this.setCommon(c, camera, W, Hh);
    c.tColor.value = this.main.texture;
    c.tAO.value = this.aoA.texture; c.tVol.value = this.volA.texture; c.tSSR.value = this.ssrA.texture;
    c.uHalf.value.set(this.aoA.width, this.aoA.height);
    c.uHalfV.value.set(this.volA.width, this.volA.height);
    this.pass(this.comb, this.combRT);

    // bloom
    const d = this.down.uniforms, u = this.up.uniforms;
    let src = this.combRT.texture, sw = W, sh = Hh;
    for (let i = 0; i < this.mips.length; i++) {
      d.tIn.value = src; d.uTexel.value.set(1 / sw, 1 / sh); d.uFirst.value = i === 0 ? 1 : 0;
      d.uThresh.value = 0.9 / Math.max(0.05, ctx.exposure || 1);
      this.pass(this.down, this.mips[i].a);
      src = this.mips[i].a.texture; sw = this.mips[i].a.width; sh = this.mips[i].a.height;
    }
    for (let i = this.mips.length - 2; i >= 0; i--) {
      const lower = i === this.mips.length - 2 ? this.mips[i + 1].a : this.mips[i + 1].b;
      u.tIn.value = lower.texture; u.tBase.value = this.mips[i].a.texture;
      u.uTexel.value.set(1 / lower.width, 1 / lower.height); u.uMix.value = 1;
      this.pass(this.up, this.mips[i].b);
    }

    // final
    const f = this.final.uniforms;
    f.tComb.value = this.combRT.texture;
    f.tBloom.value = this.mips.length > 1 ? this.mips[0].b.texture : this.mips[0].a.texture;
    f.uInvProj.value.copy(camera.projectionMatrixInverse);
    f.uCamWorld.value.copy(camera.matrixWorld);
    const vpNow = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    f.uPrevVP.value.copy(this.hasPrev ? this.prevVP : vpNow);
    this.prevVP.copy(vpNow); this.hasPrev = true;
    f.uRes.value.set(W, Hh);
    f.uTime.value = G.time;
    f.uFrame.value = this.frame % 64;
    f.uFade.value = G.fade;
    f.uFear.value = P.fear;
    f.uExposure.value = ctx.exposure;
    f.uFocus.value = ctx.focus || 3;
    f.uAperture.value = ctx.aperture || 0;
    f.uMB.value = this.ultra ? (ctx.mb ?? 0.5) : 0;
    const h = P.hidden;
    f.uHideAmt.value = h ? Math.min(1, P.hideT * 1.4) : 0;
    f.uHide.value = h ? (h.low ? 3 : h.curtain ? 2 : 1) : 0;
    f.uHideOpen.value = P.peek || 0;
    this.pass(this.final, null);
  }

  // Cut: the next frame has no history to blur against.
  cut() { this.hasPrev = false; }
}
