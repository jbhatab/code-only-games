// GLSL for every look in the game. All materials draw in sRGB directly (no tone mapping) and are 2D layers
// ordered by renderOrder, so depth testing is off everywhere.

import * as THREE from 'three';

const COMMON = /* glsl */`
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
`;

// ---------------------------------------------------------------- glass
const GLASS_VS = /* glsl */`
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const GLASS_FS = /* glsl */`
precision highp float;
uniform sampler2D map;
uniform vec4 uvRect;
uniform float time, light, flash, opacity, dissolve, crackAmt, sheen, bump, seed, ghost, desat;
uniform vec2 tilt, crackAt;
uniform vec3 tint, mulTint, lit;
uniform float tintAmt;
uniform vec4 archInfo;  // halfW px, height px, spring px, enabled
varying vec2 vUv;
varying vec3 vWorld;
${COMMON}
float vor(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float d1 = 9.0, d2 = 9.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(float(x), float(y));
    vec2 o = hash22(i + g + seed);
    float d = length(g + o - f);
    if(d < d1){ d2 = d1; d1 = d; } else if(d < d2){ d2 = d; }
  }
  return d2 - d1;
}
void main(){
  vec2 uv = mix(uvRect.xy, uvRect.zw, vUv);
  vec4 t = texture2D(map, uv);
  float a = t.a;
  float cover = smoothstep(0.004, 0.03, a);
  float archEdge = 0.0;
  if (archInfo.w > 0.5) {
    vec2 p = vec2((vUv.x - 0.5) * 2.0 * archInfo.x, vUv.y * archInfo.y);
    float sp = archInfo.z;
    float inside = 1.0;
    if (p.y > sp) {
      float r = 2.0 * archInfo.x;
      float dR = r - length(p - vec2(-archInfo.x, sp));
      float dL = r - length(p - vec2(archInfo.x, sp));
      float d = min(dR, dL);
      inside = smoothstep(-1.0, 1.0, d);
      archEdge = 1.0 - smoothstep(1.5, 4.0, d);
    }
    float side = archInfo.x - abs(p.x);
    inside *= smoothstep(-1.0, 1.0, side) * smoothstep(-1.0, 1.0, p.y);
    archEdge = max(archEdge, 1.0 - smoothstep(1.5, 4.0, min(side, p.y)));
    cover *= inside;
  }
  if (cover < 0.01) discard;
  float leadM = 1.0 - smoothstep(0.2, 0.235, a);
  leadM = max(leadM, archEdge);
  float h = clamp((a - 0.25) / 0.75, 0.0, 1.0);
  vec2 g = vec2(dFdx(h), dFdy(h)) * bump;
  vec3 n = normalize(vec3(-g, 1.0));
  // transmitted light through the glass
  vec3 base = t.rgb;
  if (desat > 0.0) base = mix(base, vec3(dot(base, vec3(0.3,0.59,0.11))), desat);
  float wob = 0.88 + 0.24 * sin(vUv.y * 7.0 + n.x * 4.0 + time * 0.5 + seed) * sin(vUv.x * 5.0 - n.y * 3.0 + time * 0.31);
  vec3 glass = base * light * mix(1.0, wob, 0.35) * mulTint;
  // front reflections
  vec3 L = normalize(vec3(-0.45 + tilt.x * 1.6, 0.6 + tilt.y * 1.6, 0.7));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 70.0);
  float band = exp(-pow((vUv.x * 0.8 + vUv.y * 0.6 - 0.75 + tilt.x * 2.2 - tilt.y * 1.6) * 3.2, 2.0)) * sheen;
  vec3 col = glass + spec * 0.45 + band * (0.12 + 0.35 * base);
  vec3 leadCol = (archEdge > 0.5 ? vec3(0.11, 0.105, 0.12) : t.rgb) * (0.9 + spec * 2.5) + band * 0.06;
  col = mix(col, leadCol, leadM);
  col += lit * (1.0 - leadM) * 0.35;
  col = mix(col, tint, tintAmt * (1.0 - leadM * 0.7));
  // cracks spreading from a point
  if (crackAmt > 0.0) {
    vec2 cp = vUv * vec2(7.0, 7.0 * archInfo.y / max(archInfo.x * 2.0, 1.0));
    float e = vor(cp + seed);
    float reach = crackAmt * 1.6 - length(vUv - crackAt) * 1.4;
    float line = (1.0 - smoothstep(0.0, 0.035, e)) * smoothstep(0.0, 0.25, reach);
    col = mix(col, vec3(1.0, 0.98, 0.92), line * 0.6 * (1.0 - leadM));
  }
  // dying glass breaks up
  float al = opacity * cover;
  if (dissolve > 0.0) {
    float nz = hash12(floor(vUv * 18.0) + seed) * 0.7 + hash12(vUv * 90.0) * 0.3;
    if (nz < dissolve) discard;
    col += vec3(1.0, 0.9, 0.7) * (1.0 - smoothstep(0.0, 0.08, nz - dissolve)) * 1.5;
  }
  col += flash * vec3(1.0, 0.97, 0.9) * (1.0 - leadM * 0.6);
  if (ghost > 0.0) { col = mix(col, vec3(1.0, 0.95, 0.8), ghost * 0.3); al *= 1.0 - ghost * 0.55; }
  gl_FragColor = vec4(col, al);
}`;

export function glassMaterial(tex, opts = {}) {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: tex },
      uvRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      time: { value: 0 },
      light: { value: opts.light === undefined ? 1.0 : opts.light },
      flash: { value: 0 },
      opacity: { value: 1 },
      dissolve: { value: 0 },
      crackAmt: { value: 0 },
      crackAt: { value: new THREE.Vector2(0.5, 0.5) },
      sheen: { value: opts.sheen === undefined ? 0.4 : opts.sheen },
      bump: { value: opts.bump === undefined ? 2.2 : opts.bump },
      seed: { value: Math.random() * 10 },
      tilt: { value: new THREE.Vector2(0, 0) },
      tint: { value: new THREE.Color(1, 1, 1) },
      tintAmt: { value: 0 },
      mulTint: { value: new THREE.Color(1, 1, 1) },
      lit: { value: new THREE.Color(0, 0, 0) },
      archInfo: { value: new THREE.Vector4(1, 1, 1, 0) },
      ghost: { value: 0 },
      desat: { value: 0 },
    },
    vertexShader: GLASS_VS,
    fragmentShader: GLASS_FS,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  return m;
}

// ---------------------------------------------------------------- background: wall, lancet, floor, pools
const BG_VS = /* glsl */`
varying vec2 vPx;
uniform vec2 res;
void main(){
  vPx = vec2(uv.x * res.x, (1.0 - uv.y) * res.y);
  gl_Position = vec4(position.xy * 2.0, 0.0, 1.0);
}`;

const BG_FS = /* glsl */`
precision highp float;
uniform vec2 res;
uniform float time, u, horizon, floorY, lightAmt, dim, mode, flare;
uniform vec4 lancet;          // x, y, w, h in px
uniform vec4 slots[5];        // x,y,w,h
uniform float slotFill[5];
uniform vec3 avgLight;
uniform sampler2D noiseTex;
uniform sampler2D lightTex;   // the window's panes, side by side
uniform float shade;
varying vec2 vPx;
${COMMON}
float noise(vec2 p){ return texture2D(noiseTex, p / 256.0).r; }
float fbm(vec2 p){ return noise(p) * 0.6 + noise(p * 2.3 + 17.0) * 0.3 + noise(p * 5.1 + 3.0) * 0.1; }
// pointed arch distance (negative inside) for an opening
float archD(vec2 p, vec4 r){
  vec2 q = p - vec2(r.x + r.z * 0.5, r.y + r.w);
  q.y = -q.y;   // up from the sill
  float hw = r.z * 0.5;
  float sp = r.w - hw * 1.732;
  float dSide = abs(q.x) - hw;
  float dBot = -q.y;
  float d = max(dSide, dBot);
  if (q.y > sp) {
    float rr = 2.0 * hw;
    float dr = length(q - vec2(-hw, sp)) - rr;
    float dl = length(q - vec2(hw, sp)) - rr;
    d = max(max(dr, dl), dBot);
  }
  return d;
}
void main(){
  vec2 p = vPx;
  vec3 col;
  float U = u;
  // ---------- the wall
  float bw = 54.0 * U, bh = 27.0 * U;
  vec2 bp = p / vec2(bw, bh);
  float row = floor(bp.y);
  bp.x += mod(row, 2.0) * 0.5;
  vec2 cell = floor(bp);
  vec2 f = fract(bp);
  float tone = hash12(cell) * 0.5 + 0.5;
  float mort = smoothstep(0.0, 0.05, f.x) * smoothstep(1.0, 0.95, f.x) * smoothstep(0.0, 0.08, f.y) * smoothstep(1.0, 0.9, f.y);
  float rough = fbm(p * 0.9 / U);
  vec3 stone = mix(vec3(0.15, 0.135, 0.16), vec3(0.26, 0.235, 0.25), tone) * (0.75 + 0.5 * rough);
  stone *= 0.55 + 0.45 * mort;
  // block edge highlight (light from above)
  stone += vec3(0.05, 0.045, 0.04) * smoothstep(0.12, 0.0, f.y) * mort;
  col = stone;
  // glow around the lancet
  vec2 lc = vec2(lancet.x + lancet.z * 0.5, lancet.y + lancet.w * 0.55);
  float ld = length((p - lc) / vec2(lancet.z * 0.9, lancet.w * 1.3));
  col += (vec3(0.55, 0.45, 0.3) * 0.35 + avgLight * 0.5) * exp(-ld * ld * 1.2) * lightAmt;
  // ---------- great arch moulding around the lancet
  vec4 big = vec4(lancet.x - 18.0 * U, lancet.y - 14.0 * U, lancet.z + 36.0 * U, lancet.w + 22.0 * U);
  float dBig = archD(p, vec4(big.x, big.y - lancet.w * 0.55, big.z, big.w + lancet.w * 0.55));
  if (dBig < 0.0) {
    // recess: darker stone
    col *= 0.62;
    // tracery stone between openings
    col = mix(col, vec3(0.30, 0.27, 0.26) * (0.8 + 0.4 * rough), 0.5);
  }
  float rim = smoothstep(4.0 * U, 0.0, abs(dBig + 3.0 * U));
  col = mix(col, vec3(0.42, 0.38, 0.34) * (0.8 + 0.3 * rough), rim * 0.9);
  // openings
  for (int i = 0; i < 5; i++) {
    vec4 s = slots[i];
    float d = archD(p, s);
    if (d < 0.0) {
      // seen through an empty opening: night-blue sky with a warm dawn low, faint broken lead
      vec2 q = (p - s.xy) / s.zw;
      vec3 skyc = mix(vec3(0.30, 0.26, 0.38), vec3(0.06, 0.07, 0.16), clamp(1.0 - q.y, 0.0, 1.0));
      skyc += vec3(0.5, 0.32, 0.12) * smoothstep(0.4, 1.0, q.y) * 0.5;
      float br = smoothstep(0.03, 0.0, abs(fract(q.x * 2.0 + q.y * 1.3 + float(i) * 0.37) - 0.5) - 0.47) * step(0.55, hash12(floor(q * 3.0) + float(i)));
      skyc = mix(skyc, vec3(0.05), br * 0.8);
      col = mix(skyc, col, slotFill[i] * 0.0);
    }
    // stone frame edge
    float e = smoothstep(3.5 * U, 0.0, abs(d + 1.5 * U));
    col = mix(col, vec3(0.5, 0.45, 0.4) * (0.75 + 0.3 * rough), e * 0.8);
  }
  // ---------- floor in perspective
  if (p.y > horizon) {
    float depth = (p.y - horizon) / (res.y - horizon + 1.0);
    float z = 1.0 / (depth + 0.18);
    vec2 fp = vec2((p.x - res.x * 0.5) / (res.x * 0.5) * z * 2.2, z * 3.0);
    vec2 tc = floor(fp);
    vec2 tf = fract(fp);
    float tt = hash12(tc + 7.0);
    float grout = smoothstep(0.0, 0.04 * z, tf.x) * smoothstep(1.0, 1.0 - 0.04 * z, tf.x) * smoothstep(0.0, 0.05 * z, tf.y) * smoothstep(1.0, 1.0 - 0.05 * z, tf.y);
    vec3 fl = mix(vec3(0.16, 0.14, 0.15), vec3(0.27, 0.24, 0.23), tt) * (0.8 + 0.35 * fbm(fp * 40.0));
    fl *= 0.5 + 0.5 * grout;
    // darker far away, lit near the pools
    fl *= 0.55 + 0.6 * smoothstep(0.0, 1.0, depth);
    // pools of colored light: the window projected onto the floor
    float v = clamp((p.y - horizon) / max(floorY - horizon, 1.0), 0.0, 1.6);
    float spread = 1.0 + v * 0.9;
    float wu = (p.x - (lancet.x + lancet.z * 0.5)) / (lancet.z * spread) + 0.5;
    float wv = 1.0 - clamp(v / 1.25, 0.0, 1.0);
    vec3 pool = vec3(0.0);
    if (wu > 0.0 && wu < 1.0 && v > 0.05 && v < 1.3) {
      vec2 lu = vec2(wu, 1.0 - wv);
      vec2 o = vec2(1.2 / 160.0, 1.2 / 64.0) * (1.0 + v);
      pool = (texture2D(lightTex, lu, 1.5).rgb * 2.0 + texture2D(lightTex, lu + o, 1.5).rgb + texture2D(lightTex, lu - o, 1.5).rgb
            + texture2D(lightTex, lu + vec2(o.x, -o.y), 1.5).rgb + texture2D(lightTex, lu + vec2(-o.x, o.y), 1.5).rgb) / 6.0;
      pool *= smoothstep(0.05, 0.3, v) * smoothstep(1.3, 0.9, v);
    }
    fl += pool * fl * 4.5 * lightAmt * (1.0 - shade * 0.7) + pool * 0.18 * lightAmt;
    // ambient bounce
    fl += avgLight * 0.08 * (1.0 - depth);
    // horizon edge: the wall's foot in shadow
    fl *= smoothstep(0.0, 0.05, depth) * 0.7 + 0.3;
    col = fl;
  }
  // ---------- columns framing the nave
  float colW = 46.0 * U;
  for (int k = 0; k < 2; k++) {
    float cx = k == 0 ? colW * 0.15 : res.x - colW * 0.15;
    float dx = (p.x - cx) / colW;
    if (abs(dx) < 1.0) {
      float sh = sqrt(1.0 - dx * dx);
      vec3 cc = vec3(0.2, 0.18, 0.19) * (0.35 + 0.75 * sh * (0.5 + 0.5 * (k == 0 ? -dx : dx) * -1.0 + 0.5));
      cc *= 0.8 + 0.3 * fbm(vec2(p.x * 0.5, p.y * 0.05) / U);
      float fl2 = abs(fract(dx * 2.0) - 0.5);
      cc *= 0.85 + 0.15 * smoothstep(0.0, 0.1, fl2);
      col = mix(col, cc, smoothstep(1.0, 0.92, abs(dx)));
    }
  }
  // vignette and global dim
  vec2 vv = (p / res - 0.5);
  col *= 1.0 - dot(vv, vv) * 0.9;
  col *= dim;
  col += flare * (vec3(1.0, 0.92, 0.75) * 0.08 + avgLight * 0.35);
  gl_FragColor = vec4(col, 1.0);
}`;

export function bgMaterial(noiseTex, lightTex) {
  const slots = [];
  for (let i = 0; i < 5; i++) slots.push(new THREE.Vector4(0, 0, 1, 1));
  return new THREE.ShaderMaterial({
    uniforms: {
      res: { value: new THREE.Vector2(1, 1) },
      time: { value: 0 },
      u: { value: 1 },
      horizon: { value: 300 },
      floorY: { value: 500 },
      lightAmt: { value: 1 },
      dim: { value: 1 },
      mode: { value: 0 },
      flare: { value: 0 },
      lancet: { value: new THREE.Vector4(0, 0, 100, 100) },
      slots: { value: slots },
      slotFill: { value: [0, 0, 0, 0, 0] },
      avgLight: { value: new THREE.Color(0, 0, 0) },
      noiseTex: { value: noiseTex },
      lightTex: { value: lightTex },
      shade: { value: 0 },
    },
    vertexShader: BG_VS,
    fragmentShader: BG_FS,
    depthTest: false,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- light beams with drifting dust
const BEAM_VS = /* glsl */`
varying vec2 vPx;
uniform vec2 res;
void main(){
  vPx = vec2(uv.x * res.x, (1.0 - uv.y) * res.y);
  gl_Position = vec4(position.xy * 2.0, 0.0, 1.0);
}`;
const BEAM_FS = /* glsl */`
precision highp float;
uniform vec2 res;
uniform vec4 lancet;
uniform float horizon, floorY, time, amt, shade, u;
uniform sampler2D lightTex;
uniform sampler2D noiseTex;
varying vec2 vPx;
void main(){
  vec2 p = vPx;
  float top = lancet.y + lancet.w;
  if (p.y < top - lancet.w * 0.6) discard;
  // follow the beam back to the window: lower on screen = later along the beam = wider spread
  float v = clamp((p.y - top) / max(floorY - top, 1.0), 0.0, 1.3);
  float spread = 1.0 + v * 0.9;
  float wu = (p.x - (lancet.x + lancet.z * 0.5)) / (lancet.z * spread) + 0.5;
  if (wu < 0.0 || wu > 1.0) discard;
  vec3 c = texture2D(lightTex, vec2(wu, 0.5), 3.0).rgb;
  float n = texture2D(noiseTex, vec2(p.x / 300.0 / u - time * 0.012, p.y / 500.0 / u + time * 0.02)).r;
  float n2 = texture2D(noiseTex, vec2(p.x / 90.0 / u + time * 0.02, p.y / 140.0 / u - time * 0.01)).r;
  float fall = smoothstep(-0.15, 0.1, v) * (1.0 - smoothstep(0.7, 1.3, v));
  float edge = smoothstep(0.0, 0.06, wu) * smoothstep(1.0, 0.94, wu);
  float a = fall * edge * (0.55 + 0.6 * n) * (0.8 + 0.4 * n2) * amt * (1.0 - shade * 0.8);
  gl_FragColor = vec4(c * a * 0.55, 1.0);
}`;

export function beamMaterial(noiseTex, lightTex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      res: { value: new THREE.Vector2(1, 1) },
      lancet: { value: new THREE.Vector4(0, 0, 1, 1) },
      horizon: { value: 300 },
      floorY: { value: 500 },
      time: { value: 0 },
      amt: { value: 1 },
      shade: { value: 0 },
      u: { value: 1 },
      lightTex: { value: lightTex },
      noiseTex: { value: noiseTex },
    },
    vertexShader: BEAM_VS,
    fragmentShader: BEAM_FS,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- dust motes (points) lit by the beams
const DUST_VS = /* glsl */`
attribute vec4 seed;
uniform vec2 res;
uniform vec4 lancet;
uniform float floorY, time, u, dpr, amt;
uniform sampler2D lightTex;
varying vec3 vCol;
varying float vA;
void main(){
  float t = time * (0.02 + seed.z * 0.03);
  float x = fract(seed.x + sin(t * 3.0 + seed.w * 6.0) * 0.02 + t * 0.15 * (seed.w - 0.5));
  float y = fract(seed.y + t * 0.5);
  vec2 p = vec2(x * res.x, lancet.y + lancet.w * 0.6 + y * (floorY - lancet.y));
  float top = lancet.y + lancet.w;
  float v = clamp((p.y - top) / max(floorY - top, 1.0), 0.0, 1.3);
  float spread = 1.0 + v * 0.9;
  float wu = (p.x - (lancet.x + lancet.z * 0.5)) / (lancet.z * spread) + 0.5;
  vec3 c = vec3(0.0);
  if (wu > 0.0 && wu < 1.0) c = textureLod(lightTex, vec2(wu, 0.5), 2.0).rgb;
  float lum = dot(c, vec3(0.33));
  vCol = mix(vec3(0.9, 0.85, 0.7), c * 1.6 + 0.2, 0.6);
  vA = (0.08 + lum * 1.6) * smoothstep(0.0, 0.1, y) * smoothstep(1.0, 0.85, y) * amt;
  gl_Position = vec4(p.x / res.x * 2.0 - 1.0, 1.0 - p.y / res.y * 2.0, 0.0, 1.0);
  gl_PointSize = (1.2 + seed.z * 2.6) * u * dpr;
}`;
const DUST_FS = /* glsl */`
precision highp float;
varying vec3 vCol;
varying float vA;
void main(){
  vec2 q = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(q));
  gl_FragColor = vec4(vCol * a * vA, 1.0);
}`;

export function dustMaterial(lightTex) {
  return new THREE.ShaderMaterial({
    uniforms: {
      res: { value: new THREE.Vector2(1, 1) },
      lancet: { value: new THREE.Vector4(0, 0, 1, 1) },
      floorY: { value: 500 },
      time: { value: 0 },
      u: { value: 1 },
      dpr: { value: 1 },
      amt: { value: 1 },
      lightTex: { value: lightTex },
    },
    vertexShader: DUST_VS,
    fragmentShader: DUST_FS,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- shards and glows (instanced)
const SHARD_VS = /* glsl */`
attribute vec3 bary;
attribute vec4 iCol;
varying vec3 vB;
varying vec4 vC;
void main(){
  vB = bary;
  vC = iCol;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const SHARD_FS = /* glsl */`
precision highp float;
varying vec3 vB;
varying vec4 vC;
void main(){
  float e = min(min(vB.x, vB.y), vB.z);
  float lead = 1.0 - smoothstep(0.06, 0.12, e);
  vec3 c = vC.rgb * (0.9 + 0.5 * vB.x);
  c = mix(c, vec3(0.1, 0.1, 0.12), lead * 0.85);
  gl_FragColor = vec4(c, vC.a);
}`;

export function shardMaterial() {
  return new THREE.ShaderMaterial({ vertexShader: SHARD_VS, fragmentShader: SHARD_FS, transparent: true, depthTest: false, depthWrite: false });
}

const GLOW_VS = /* glsl */`
attribute vec4 iCol;
attribute float iKind;
varying vec2 vUv;
varying vec4 vC;
varying float vK;
void main(){
  vUv = uv;
  vC = iCol;
  vK = iKind;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const GLOW_FS = /* glsl */`
precision highp float;
varying vec2 vUv;
varying vec4 vC;
varying float vK;
void main(){
  vec2 q = vUv - 0.5;
  float a;
  if (vK < 0.5) a = exp(-dot(q, q) * 14.0);                       // soft glow
  else if (vK < 1.5) { float r = length(q) * 2.0; a = smoothstep(0.12, 0.0, abs(r - 0.8)) ; }  // ring
  else if (vK < 2.5) { a = max(exp(-q.x * q.x * 900.0) * exp(-q.y*q.y*6.0), exp(-q.y * q.y * 900.0) * exp(-q.x*q.x*6.0)); a += exp(-dot(q,q)*40.0); } // sparkle
  else { a = exp(-q.x * q.x * 60.0) * smoothstep(0.5, 0.2, abs(q.y)); }  // streak
  gl_FragColor = vec4(vC.rgb * a * vC.a, 1.0);
}`;

export function glowMaterial() {
  return new THREE.ShaderMaterial({ vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false });
}

// plain textured sprite for labels (canvas textures, premultiplied off)
const LABEL_VS = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
const LABEL_FS = /* glsl */`
precision highp float;
uniform sampler2D map;
uniform float opacity;
uniform vec3 add;
varying vec2 vUv;
void main(){ vec4 t = texture2D(map, vUv); gl_FragColor = vec4(t.rgb + add * t.a, t.a * opacity); }`;

export function labelMaterial(tex) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, opacity: { value: 1 }, add: { value: new THREE.Color(0, 0, 0) } },
    vertexShader: LABEL_VS, fragmentShader: LABEL_FS, transparent: true, depthTest: false, depthWrite: false,
  });
}

// soft dark shadow blob
const SHADOW_FS = /* glsl */`
precision highp float;
uniform float opacity;
uniform float soft;
varying vec2 vUv;
void main(){
  vec2 q = abs(vUv - 0.5) * 2.0;
  vec2 d = max(q - (1.0 - soft), 0.0) / soft;
  float a = 1.0 - smoothstep(0.0, 1.0, length(d));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a * opacity);
}`;
export function shadowMaterial(soft = 0.5) {
  return new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 0.5 }, soft: { value: soft } },
    vertexShader: LABEL_VS, fragmentShader: SHADOW_FS, transparent: true, depthTest: false, depthWrite: false,
  });
}

// a translucent dark scrim with a faint stained-glass vignette
const SCRIM_FS = /* glsl */`
precision highp float;
uniform float opacity;
varying vec2 vUv;
void main(){
  vec2 q = vUv - 0.5;
  float v = 0.75 + dot(q, q) * 0.9;
  gl_FragColor = vec4(0.03, 0.025, 0.04, opacity * v);
}`;
export function scrimMaterial() {
  return new THREE.ShaderMaterial({ uniforms: { opacity: { value: 0.8 } }, vertexShader: LABEL_VS, fragmentShader: SCRIM_FS, transparent: true, depthTest: false, depthWrite: false });
}
