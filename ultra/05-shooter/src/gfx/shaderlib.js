// Shader injections shared by every lit surface in the foundry.
// The hall is lit by analytic lights evaluated in the standard PBR path, each with its own shadow:
//   the casting pit (a 9 m molten area light; paraboloid shadow map filtered as a soft area light),
//   the open channels (line lights), slag puddles, pour streams and the boss core,
//   the turbine shaft (the star through the spinning blades, a gobo plus an orthographic shadow map),
//   the planet window (cold light through the mullions, soft orthographic shadow),
//   high bay lamps in the ceiling coffers (cold pools of light on the deck).
// Screen space ambient occlusion from the prepass darkens indirect light and adds contact shadow.
// Reflections use a box projected cube map of the hall so wet floors mirror the pit and the windows.

import * as THREE from 'three';

export const LAMPS = [];
{
  // high bay lamps over the deck lanes and the corners, hung below the coffers
  const ring = [[-2.75, -13.75], [2.75, -13.75], [-2.75, 13.75], [2.75, 13.75], [-13.75, -2.75], [-13.75, 2.75], [13.75, -2.75], [13.75, 2.75],
    [-13.75, -13.75], [13.75, -13.75], [-13.75, 13.75], [13.75, 13.75]];
  for (const [x, z] of ring) LAMPS.push([x, 14.6, z]);
}

// a small tileable 3D value noise made at start up (slag, smoke, grime)
function noise3D(n) {
  // tileable smooth value noise: random lattice, blurred in place three times along each axis
  let a = new Float32Array(n * n * n);
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < a.length; i++) a[i] = rnd();
  const idx = (x, y, z) => ((z + n) % n) * n * n + ((y + n) % n) * n + ((x + n) % n);
  for (let pass = 0; pass < 2; pass++) for (let ax = 0; ax < 3; ax++) {
    const b = new Float32Array(a.length);
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += a[ax === 0 ? idx(x + k, y, z) : ax === 1 ? idx(x, y + k, z) : idx(x, y, z + k)] * [1, 4, 6, 4, 1][k + 2];
      b[idx(x, y, z)] = s / 16;
    }
    a = b;
  }
  let mn = 1, mx = 0;
  for (const v of a) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Math.round((a[i] - mn) / (mx - mn) * 255);
  const t = new THREE.Data3DTexture(out, n, n, n);
  t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}


export const U = {
  tNoise3: { value: noise3D(32) }, uEmisScale: { value: 1 },
  uTime: { value: 0 },
  uChan: { value: 0 }, // channels open 0..1
  uPit: { value: 1 }, // pit glow strength
  uPud: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -50, 0, 0)) }, // x y z strength
  uStream: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] }, // x z yTop strength
  uStreamY: { value: [0, 0] },
  uFanRot: { value: 0 },
  uFanPos: { value: new THREE.Vector3(0, 17, 0) },
  uFanDir: { value: new THREE.Vector3(0.28, -1, 0.42).normalize() },
  uFanR: { value: 6.2 },
  uFanI: { value: 1 },
  uWinDir: { value: new THREE.Vector3(0.18, -0.36, 1).normalize() }, // direction light travels (from the window inward)
  uWinI: { value: 1 },
  uBoxMin: { value: new THREE.Vector3(-22, -1.6, -22) },
  uBoxMax: { value: new THREE.Vector3(22, 17, 22) },
  uCubePos: { value: new THREE.Vector3(0, 3, 0) },
  uBossGlow: { value: new THREE.Vector4(0, -50, 0, 0) }, // boss core light
  uFlash: { value: 0 },
  // light strengths (tuned against the tone map exposure)
  uPitI: { value: 250 },
  uLampI: { value: 1 },
  uLampP: { value: LAMPS.map((p) => new THREE.Vector3(p[0], p[1], p[2])) },
  // shadows
  uShadowsOn: { value: 0 }, uVmProj: { value: new THREE.Matrix4() },
  tPitShadow: { value: null }, uPitPos: { value: new THREE.Vector3(0, 1.3, 0) }, uPitFar: { value: 64 }, uPitScale: { value: 0.62 }, uPitShadowTexel: { value: 1 / 1024 },
  tFanShadow: { value: null }, uFanShadowM: { value: new THREE.Matrix4() }, uFanShadowTexel: { value: 1 / 1024 },
  tWinShadow: { value: null }, uWinShadowM: { value: new THREE.Matrix4() }, uWinShadowTexel: { value: 1 / 1024 },
  tTopShadow: { value: null }, uTopShadowM: { value: new THREE.Matrix4() }, uTopShadowTexel: { value: 1 / 1024 },
  // screen space ambient occlusion
  tAO: { value: null }, uAOTexel: { value: new THREE.Vector2(1, 1) }, uAOOn: { value: 0 },
};

export const COMMON = /* glsl */`
uniform float uTime, uChan, uPit, uFanRot, uFanR, uFanI, uWinI, uFlash, uPitI, uLampI, uShadowsOn, uAOOn;
uniform vec4 uPud[8];
uniform vec4 uStream[2];
uniform float uStreamY[2];
uniform vec3 uFanPos, uFanDir, uWinDir, uBoxMin, uBoxMax, uCubePos;
uniform vec4 uBossGlow;
uniform vec3 uLampP[${LAMPS.length}];
uniform sampler2D tPitShadow, tFanShadow, tWinShadow, tTopShadow, tAO;
uniform highp sampler3D tNoise3;
uniform float uEmisScale;
uniform vec3 uPitPos; uniform float uPitFar, uPitScale, uPitShadowTexel, uFanShadowTexel, uWinShadowTexel, uTopShadowTexel;
uniform mat4 uFanShadowM, uWinShadowM, uTopShadowM;
uniform vec2 uAOTexel;
varying vec3 vWPos;
const vec3 SLAG_COL = vec3(1.0, 0.36, 0.09);
const vec3 FAN_COL = vec3(1.0, 0.9, 0.76);
const vec3 WIN_COL = vec3(0.42, 0.62, 1.0);
const vec3 LAMP_COL = vec3(0.78, 0.9, 1.0);

float fanMask(vec3 p) {
  // project p up the shaft onto the fan plane, then test blades
  float s = (uFanPos.y - p.y) / max(-uFanDir.y, 0.05);
  vec3 q = p - uFanDir * s;
  vec2 d = q.xz - uFanPos.xz;
  float r = length(d);
  float a = atan(d.y, d.x) - uFanRot;
  float blades = smoothstep(-0.18, 0.18, sin(a * 7.0 + r * 0.35));
  float ring = smoothstep(uFanR, uFanR - 0.35, r) * smoothstep(0.9, 1.3, r);
  float strut = smoothstep(0.05, 0.14, abs(fract((atan(d.y, d.x)) * 0.477 + 0.25) - 0.5));
  return blades * ring * strut;
}
float winMask(vec3 p) {
  // trace back toward the north window plane z = -22 along the light
  float s = (p.z + 22.0) / max(uWinDir.z, 0.05);
  vec3 q = p - uWinDir * s;
  float inX = smoothstep(16.0, 15.4, abs(q.x));
  float inY = smoothstep(6.6, 7.1, q.y) * smoothstep(15.0, 14.4, q.y);
  float mx = smoothstep(0.06, 0.16, abs(fract(q.x / 4.0) - 0.5) * 4.0 - 0.0);
  float my = smoothstep(0.05, 0.14, abs(fract((q.y - 6.8) / 2.7) - 0.5) * 2.0);
  return inX * inY * mx * my;
}
vec3 closestBox(vec3 p, vec3 mn, vec3 mx) { return clamp(p, mn, mx); }
vec3 closestSeg(vec3 p, vec3 a, vec3 b) { vec3 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return a + ab * t; }
float ignoise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

const vec2 PD[16] = vec2[](
  vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.094184101, -0.92938870), vec2(0.34495938, 0.29387760),
  vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),
  vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),
  vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790));

// the pit: a soft area light 9 m across. Blocker search, then a filter as wide as the penumbra.
float pitShadow(vec3 P, vec3 N) {
  if (uShadowsOn < 0.5) return 1.0;
  vec3 v = P + N * 0.08 - uPitPos;
  float d = length(v); vec3 dir = v / max(d, 1e-3);
  if (dir.y < -0.5) return 1.0;
  float den = 1.0 + max(dir.y, -0.8);
  vec2 uv = dir.xz / den * uPitScale * 0.5 + 0.5;
  float z = d / uPitFar;
  float k = uPitScale * 0.5 / den;
  float rot = ignoise(gl_FragCoord.xy) * 6.2832;
  float cr = cos(rot), sr = sin(rot);
  mat2 R = mat2(cr, sr, -sr, cr);
  float searchR = clamp(2.2 / d * k, uPitShadowTexel * 2.0, 0.05);
  float bsum = 0.0, bn = 0.0;
  for (int i = 0; i < 8; i++) {
    float sz = texture2D(tPitShadow, uv + R * PD[i * 2] * searchR).r;
    if (sz < z - 0.0012) { bsum += sz; bn += 1.0; }
  }
  if (bn < 0.5) return 1.0;
  if (bn > 7.5 && z - bsum / bn > 0.02) return 0.0;
  float zb = bsum / bn;
  float pen = clamp((z - zb) / max(zb, 1e-3), 0.0, 4.0) * 3.2;
  float fr = clamp(pen / d * k, uPitShadowTexel * 1.5, 0.06);
  float s = 0.0;
  for (int i = 0; i < 16; i++) {
    float sz = texture2D(tPitShadow, uv + R * PD[i] * fr).r;
    s += step(z - 0.0008 - fr * 0.05, sz);
  }
  return s / 16.0;
}
// overhead occlusion: soft like light from many lamps above, the penumbra grows with the height of the blocker
float gTopSh = 1.0;
vec4 gMask = vec4(1.0);
float topShadow(vec3 P, vec3 N) {
  if (uShadowsOn < 0.5) return 1.0;
  vec3 c = (uTopShadowM * vec4(P + N * 0.05, 1.0)).xyz;
  if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float rot = ignoise(gl_FragCoord.xy + 41.0) * 6.2832;
  float cr = cos(rot), sr = sin(rot);
  mat2 R = mat2(cr, sr, -sr, cr);
  const float RANGE = 23.9; const float SIDE = 46.0;
  float searchR = 1.4 / SIDE;
  float bsum = 0.0, bn = 0.0;
  for (int i = 0; i < 8; i++) {
    float sz = texture2D(tTopShadow, c.xy + R * PD[i * 2 + 1] * searchR).r;
    if (sz < c.z - 0.002) { bsum += sz; bn += 1.0; }
  }
  if (bn < 0.5) return 1.0;
  if (bn > 7.5) return 0.0;
  float dh = (c.z - bsum / bn) * RANGE;
  float fr = clamp(dh * 0.32 / SIDE, uTopShadowTexel * 1.5, 2.0 / SIDE);
  float s = 0.0;
  for (int i = 0; i < 12; i++) s += step(c.z - 0.0012, texture2D(tTopShadow, c.xy + R * PD[i] * fr).r);
  return s / 12.0;
}
float orthoShadow(sampler2D t, mat4 M, vec3 P, vec3 N, float texel, float rad, float bias) {
  if (uShadowsOn < 0.5) return 1.0;
  vec3 c = (M * vec4(P + N * 0.04, 1.0)).xyz;
  if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float rot = ignoise(gl_FragCoord.xy + 17.0) * 6.2832;
  float cr = cos(rot), sr = sin(rot);
  mat2 R = mat2(cr, sr, -sr, cr);
  float s = 0.0;
  for (int i = 0; i < 12; i++) s += step(c.z - bias, texture2D(t, c.xy + R * PD[i] * texel * rad).r);
  return s / 12.0;
}
`;

const VERT_DECL = `varying vec3 vWPos;\n`;
const VERT_WPOS = /* glsl */`
#ifdef USE_INSTANCING
  vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
`;

// custom lights, run inside main() right after the built in lights
const LIGHTS = /* glsl */`
if (uAOOn > 0.5) gMask = texture2D(tAO, gl_FragCoord.xy * uAOTexel);
{
  vec3 P = vWPos;
  vec3 Nw = inverseTransformDirection(geometryNormal, viewMatrix);
  IncidentLight il; il.visible = true;
  float chanD2 = 1e9;
  // the casting pit: an area light filling the pit and the heat above it
#ifndef NO_PIT_LIGHT
  {
    vec3 c = closestBox(P, vec3(-4.6, -1.4, -4.6), vec3(4.6, 1.5, 4.6));
    vec3 L = c - P; float d2 = dot(L, L); L = d2 > 1e-4 ? L * inversesqrt(d2) : vec3(0.0, 1.0, 0.0);
    float flick = 0.92 + 0.08 * sin(uTime * 7.3 + P.x * 0.3) * sin(uTime * 3.1 + P.z * 0.2);
    float sh = uAOOn > 0.5 ? gMask.g : pitShadow(P, Nw);
    il.color = SLAG_COL * (uPitI * uPit * flick * sh / (d2 + 18.0));
    il.direction = normalize((viewMatrix * vec4(L, 0.0)).xyz);
    RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  // open channels: four line lights
  if (uChan > 0.01) {
    vec3 best = vec3(0.0); float bd = 1e9;
    vec3 cs[4];
    cs[0] = closestSeg(P, vec3(5.0, -0.6, 0.0), vec3(21.5, -0.6, 0.0));
    cs[1] = closestSeg(P, vec3(-5.0, -0.6, 0.0), vec3(-21.5, -0.6, 0.0));
    cs[2] = closestSeg(P, vec3(0.0, -0.6, 5.0), vec3(0.0, -0.6, 21.5));
    cs[3] = closestSeg(P, vec3(0.0, -0.6, -5.0), vec3(0.0, -0.6, -21.5));
    for (int i = 0; i < 4; i++) { vec3 L = cs[i] - P; float d = dot(L, L); if (d < bd) { bd = d; best = L; } }
    vec3 L = best * inversesqrt(max(bd, 1e-4));
    chanD2 = bd;
    il.color = SLAG_COL * (26.0 * uChan / (bd + 1.5));
    il.direction = normalize((viewMatrix * vec4(L, 0.0)).xyz);
    RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#endif
  // puddles and pour streams: cheaper, diffuse only
  vec3 pudIrr = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 pd = uPud[i];
    if (pd.w <= 0.0) continue;
    vec3 L = pd.xyz + vec3(0.0, 0.5, 0.0) - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += SLAG_COL * pd.w * 14.0 * ndl / (d2 + 0.6);
  }
  for (int i = 0; i < 2; i++) {
    vec4 st = uStream[i];
    if (st.w <= 0.0) continue;
    vec3 c = closestSeg(P, vec3(st.x, uStreamY[i], st.y), vec3(st.x, st.z, st.y));
    vec3 L = c - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += SLAG_COL * st.w * 45.0 * ndl / (d2 + 1.0);
  }
  if (uBossGlow.w > 0.0) {
    vec3 L = uBossGlow.xyz - P; float d2 = dot(L, L);
    float ndl = max(dot(normalize((viewMatrix * vec4(L, 0.0)).xyz), geometryNormal), 0.0);
    pudIrr += vec3(1.0, 0.55, 0.25) * uBossGlow.w * 1.6 * ndl / (d2 + 2.0);
  }
  // Bounce: the molten slag is the hall's key light. What it lights on the deck and in the haze throws warm light
  // back up, so everything that faces down (balcony and bridge undersides, the bellies of machines) glows orange
  // instead of going black; the planet window adds a cold fill from the north. Neither casts shadows.
  {
    vec3 fp = vec3(P.x, 0.0, P.z);
    vec3 c = clamp(fp, vec3(-4.6, 0.0, -4.6), vec3(4.6, 0.0, 4.6));
    vec3 dv = c - fp; float d2 = dot(dv, dv);
    float deck = uPitI * uPit / (d2 + 22.0) + 26.0 * uChan / (chanD2 + 2.5);
    float down = 0.5 - 0.5 * Nw.y; down *= down;
    float hf = 1.0 / (1.0 + max(P.y, 0.0) * 0.07);
    pudIrr += SLAG_COL * (deck * 0.16 * down * hf);
    float nf = 1.0 / (1.0 + (P.z + 22.0) * 0.06);
    pudIrr += WIN_COL * (uWinI * 0.55 * nf * (0.55 + 0.45 * saturate(dot(Nw, vec3(0.0, 0.25, 1.0)))));
  }
  reflectedLight.directDiffuse += pudIrr * BRDF_Lambert(material.diffuseColor);
  float topSh = uAOOn > 0.5 ? gMask.b : topShadow(P, Nw); gTopSh = topSh;
  // Many small lamps: every one adds diffuse light (cheap), only the strongest two also add a highlight.
  vec3 lampD = vec3(0.0);
  vec3 hl1 = vec3(0.0, 1.0, 0.0), hl2 = vec3(0.0, 1.0, 0.0); vec3 hc1 = vec3(0.0), hc2 = vec3(0.0);
  float hw1 = 0.0, hw2 = 0.0;
  // high bay lamps: cold downward cones from the roof
  for (int i = 0; i < ${LAMPS.length}; i++) {
    vec3 L = uLampP[i] - P; float d2 = dot(L, L); vec3 Ln = L * inversesqrt(d2);
    float cone = smoothstep(0.55, 0.95, Ln.y);
    if (cone <= 0.0) continue;
    vec3 c = LAMP_COL * (uLampI * 150.0 * cone * cone * topSh / (d2 + 1.0));
    lampD += c * saturate(dot(Nw, Ln));
    float w = c.g;
    if (w > hw1) { hw2 = hw1; hl2 = hl1; hc2 = hc1; hw1 = w; hl1 = Ln; hc1 = c; } else if (w > hw2) { hw2 = w; hl2 = Ln; hc2 = c; }
  }
  // bulkhead lamps on the pilasters, under the balcony and high on the wall: the nearest wall, the two nearest bays
  {
    vec4 dw = vec4(21.8 - P.x, P.x + 21.8, 21.8 - P.z, P.z + 21.8);
    float md = min(min(dw.x, dw.y), min(dw.z, dw.w));
    int w = md == dw.x ? 0 : md == dw.y ? 1 : md == dw.z ? 2 : 3;
    if (md < 10.0) {
      float ax = w < 2 ? P.z : P.x;
      float kf = clamp(floor((ax + 22.0) / 5.5), 0.0, 7.0);
      vec3 wn = w == 0 ? vec3(-1.0, 0.0, 0.0) : w == 1 ? vec3(1.0, 0.0, 0.0) : w == 2 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 0.0, 1.0);
      vec3 ax2 = normalize(vec3(0.0, -1.0, 0.0) + wn * 0.55);
      for (int j = 0; j < 2; j++) {
        float a = -22.0 + (kf + float(j)) * 5.5;
        for (int h = 0; h < 2; h++) {
          float y = h == 0 ? 3.7 : 11.6;
          if (w == 3 && h == 1 && abs(a) < 17.0) continue;
          vec3 lp = w == 0 ? vec3(21.75, y, a) : w == 1 ? vec3(-21.75, y, a) : w == 2 ? vec3(a, y, 21.75) : vec3(a, y, -21.75);
          vec3 L = lp - P; float d2 = dot(L, L);
          if (d2 > 100.0) continue;
          vec3 Ln = L * inversesqrt(d2);
          float cone = smoothstep(-0.2, 0.75, dot(-Ln, ax2));
          float fall = 1.0 - d2 / 100.0; fall *= fall;
          vec3 c = vec3(0.72, 0.86, 1.0) * (uLampI * 11.0 * cone * fall * (h == 1 ? topSh : 1.0) / (d2 + 0.25));
          lampD += c * saturate(dot(Nw, Ln));
          float wt = c.g;
          if (wt > hw1) { hw2 = hw1; hl2 = hl1; hc2 = hc1; hw1 = wt; hl1 = Ln; hc1 = c; } else if (wt > hw2) { hw2 = wt; hl2 = Ln; hc2 = c; }
        }
      }
    }
  }
  reflectedLight.directDiffuse += lampD * BRDF_Lambert(material.diffuseContribution);
  {
    vec3 ld = normalize((viewMatrix * vec4(hl1, 0.0)).xyz);
    reflectedLight.directSpecular += saturate(dot(geometryNormal, ld)) * hc1 * BRDF_GGX(ld, geometryViewDir, geometryNormal, material) * material.multiScatteringCompensation;
    ld = normalize((viewMatrix * vec4(hl2, 0.0)).xyz);
    reflectedLight.directSpecular += saturate(dot(geometryNormal, ld)) * hc2 * BRDF_GGX(ld, geometryViewDir, geometryNormal, material) * material.multiScatteringCompensation;
  }
  // turbine shaft: the star chopped by the spinning blades, shadowed
  {
    float m = fanMask(P) * uFanI;
    if (m > 0.001) {
      m *= orthoShadow(tFanShadow, uFanShadowM, P, Nw, uFanShadowTexel, 1.2, 0.0006);
      il.color = FAN_COL * (5.5 * m);
      il.direction = normalize((viewMatrix * vec4(-uFanDir, 0.0)).xyz);
      RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
  }
  // the planet window: cold light through the mullions, soft shadowed
  {
    float m = winMask(P) * uWinI;
    if (m > 0.001) {
      m *= orthoShadow(tWinShadow, uWinShadowM, P, Nw, uWinShadowTexel, 5.0, 0.0008);
      il.color = WIN_COL * (2.2 * m);
      il.direction = normalize((viewMatrix * vec4(-uWinDir, 0.0)).xyz);
      RE_Direct( il, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    }
  }
}
`;

// screen space AO, applied once the indirect light is known
const AO_APPLY = /* glsl */`
{
  float ssao = uAOOn > 0.5 ? gMask.r : 1.0;
  float nv = saturate(dot(geometryNormal, geometryViewDir));
  float so = saturate(pow(nv + ssao, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + ssao);
  reflectedLight.indirectDiffuse *= ssao * mix(1.0, gTopSh, 0.5);
  reflectedLight.indirectSpecular *= so;
  float cs = mix(1.0, ssao, 0.45);
  reflectedLight.directDiffuse *= cs;
  reflectedLight.directSpecular *= mix(1.0, so, 0.5);
}
`;

const BOXPROJ = /* glsl */`
vec3 boxProj(vec3 dir, float rough) {
  vec3 P = vWPos;
  vec3 rmax = (uBoxMax - P) / dir;
  vec3 rmin = (uBoxMin - P) / dir;
  vec3 rr = max(rmax, rmin);
  float fa = min(min(rr.x, rr.y), rr.z);
  vec3 hit = P + dir * fa;
  vec3 pd = normalize(hit - uCubePos);
  return normalize(mix(pd, dir, clamp(rough * 1.6, 0.0, 1.0)));
}
`;

let envPatched = null;
function envChunk() {
  if (envPatched) return envPatched;
  const src = THREE.ShaderChunk.envmap_physical_pars_fragment;
  const key = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
  if (src.indexOf(key) < 0) { envPatched = src; return src; }
  envPatched = src.replace(key, key + '\n\t\t\treflectVec = boxProj( reflectVec, roughness );');
  return envPatched;
}

// Patch a MeshStandardMaterial so it receives the foundry lights. extra: {frag: code inserted after the lights,
// fragDecl, vertDecl, vert, uniforms, color: code replacing color_fragment, rough, metal, emissive}
export function foundryMaterial(mat, extra = {}) {
  const key = extra.key || 'base';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, extra.uniforms || {});
    sh.vertexShader = 'invariant gl_Position;\n' + VERT_DECL + (extra.vertDecl || '') + sh.vertexShader
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n' + VERT_WPOS + (extra.vert || ''));
    let fs = COMMON + BOXPROJ + (extra.fragDecl || '') + '\n' + sh.fragmentShader;
    fs = fs.replace('#include <envmap_physical_pars_fragment>', envChunk());
    if (extra.color) fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + extra.color);
    if (extra.rough) fs = fs.replace('#include <roughnessmap_fragment>', extra.rough);
    if (extra.metal) fs = fs.replace('#include <metalnessmap_fragment>', extra.metal);
    if (extra.normal) fs = fs.replace('#include <normal_fragment_maps>', extra.normal);
    if (extra.emissive) fs = fs.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + extra.emissive);
    fs = fs.replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n' + LIGHTS);
    // the captured hall is very bright around the slag: use it for reflections, only a little for ambient
    fs = fs.replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n#ifdef USE_ENVMAP\n iblIrradiance *= 0.35;\n#endif');
    fs = fs.replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + AO_APPLY);
    if (extra.post) fs = fs.replace('#include <opaque_fragment>', extra.post + '\n#include <opaque_fragment>');
    sh.fragmentShader = fs;
    if (extra.onShader) extra.onShader(sh);
  };
  mat.customProgramCacheKey = () => 'foundry-' + key;
  return mat;
}
