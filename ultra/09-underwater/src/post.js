// The camera: an HDR frame with MSAA, then sun shadows, ambient occlusion, volumetric
// light (sun shafts cut by the shadow map, the lamp and the vents in the dark), depth
// of field on the diver, a bloom pyramid and a filmic tone map with lens and film.
// Every pass is a full screen triangle with its own small shader.
import * as THREE from 'three';
import { U, Q, gfx } from './gfx.js';

const TRI = new THREE.BufferGeometry();
TRI.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const VS = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fsScene = new THREE.Scene();
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsMesh = new THREE.Mesh(TRI, null);
fsMesh.frustumCulled = false;
fsScene.add(fsMesh);

function pass(frag, uniforms, opt = {}) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: VS, fragmentShader: frag,
    depthTest: false, depthWrite: false,
    blending: opt.add ? THREE.AdditiveBlending : THREE.NoBlending,
    ...(opt.add ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } : {}),
  });
}
function rt(w, h, opt = {}) {
  const t = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: opt.type ?? THREE.HalfFloatType, format: opt.format ?? THREE.RGBAFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    depthBuffer: !!opt.depth, samples: opt.samples || 0, depthTexture: opt.depthTexture || null,
  });
  t.texture.wrapS = t.texture.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

const COMMON = /* glsl */`
  uniform vec2 uRes;
  float ignN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// ---------------------------------------------------------------------------
// Ambient occlusion from depth (half resolution), alchemy style with a spiral kernel.
const AO_FS = COMMON + /* glsl */`
  uniform sampler2D tDepth; uniform mat4 uInvProj; uniform mat4 uProj; uniform vec2 uTexel; uniform float uRadius; uniform float uFrame;
  varying vec2 vUv;
  vec3 vpos(vec2 uv) { float d = texture2D(tDepth, uv).r; vec4 c = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return c.xyz / c.w; }
  void main() {
    // snap to a full resolution texel so depth and its neighbours agree
    vec2 full = 1.0 / uTexel;
    vec2 uv = (floor(vUv * full) + 0.5) * uTexel;
    float d0 = texture2D(tDepth, uv).r;
    if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }
    vec3 P = vpos(uv);
    vec3 pr = vpos(uv + vec2(uTexel.x, 0.0)), pl = vpos(uv - vec2(uTexel.x, 0.0));
    vec3 pu = vpos(uv + vec2(0.0, uTexel.y)), pd = vpos(uv - vec2(0.0, uTexel.y));
    vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
    vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
    vec3 N = normalize(cross(dx, dy));
    if (dot(N, P) > 0.0) N = -N;
    float R = uRadius * (1.0 + -P.z * 0.04);
    float rs = R * uProj[1][1] * 0.5 / -P.z;
    rs = min(rs, 0.15);
    float aspect = uRes.x / uRes.y;
    // 4x4 interleaved rotations; the combine pass blurs over the same 4x4 block
    vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
    float rnd = (dot(cell, vec2(1.0, 4.0)) / 16.0 + 0.03125) * 6.2831853 * 1.618;
    rnd = fract(rnd / 6.2831853 * 7.0) * 6.2831853;
    float ao = 0.0;
    const int N_S = 12;
    for (int i = 0; i < N_S; i++) {
      float fi = float(i) + 0.5;
      float a = fi * 2.39996 + rnd;
      float r = sqrt(fi / float(N_S)) * rs;
      vec2 o = vec2(cos(a) / aspect, sin(a)) * r;
      vec3 S = vpos(uv + o);
      vec3 v = S - P;
      float vv = dot(v, v);
      float vn = dot(v, N);
      float f = max(R * R - vv, 0.0) / (R * R);
      ao += f * max(vn - 0.015 * -P.z, 0.0) / (vv + 0.06);
    }
    ao = clamp(1.0 - ao * 2.6 / float(N_S), 0.0, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }`;

// ---------------------------------------------------------------------------
// Volumetric light, half resolution: march from the eye to the first surface.
// Sun: the caustic pattern at the surface extruded down the sun ray and cut by
// the shadow map (light shafts). Lamp: its cone with forward scattering.
// Point lights: vents, the wreck's lamps, flares and the Lantern.
const VOL_FS = COMMON + /* glsl */`
  uniform sampler2D tDepth; uniform mat4 uInvProj; uniform mat4 uCamWorld;
  uniform float uTime; uniform vec3 uCamPos; uniform vec3 uExt; uniform float uSunK; uniform float uFrame;
  uniform sampler2D uCaustic; uniform sampler2D uNoiseTex;
  uniform sampler2D uShadowTex; uniform mat4 uShadowMat; uniform vec4 uShadowP;
  uniform vec4 uLampPos; uniform vec4 uLampDir; uniform vec4 uLampP;
  uniform vec4 uPLp[4]; uniform vec4 uPLc[4];
  uniform float uSteps; uniform float uMaxDist; uniform vec4 uVolK; // sun, lamp, points, shadow darkening
  varying vec2 vUv;
  #define SUN_DIR normalize(vec3(0.25, 1.0, 0.15))
  vec3 sunAt(float y) { float d = max(-y, 0.0); return vec3(1.0, 0.97, 0.9) * exp(-d * vec3(0.035, 0.016, 0.0085)) * 1.7 * uSunK; }
  float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (12.566 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-3), 1.5)); }
  float shaft(vec3 p) {
    // where this sunbeam entered the surface, and how focused the waves made it
    vec2 q = p.xz + SUN_DIR.xz * (-p.y / SUN_DIR.y);
    float t = uTime * 0.045;
    vec2 w = texture2D(uNoiseTex, q * 0.004 + vec2(t * 0.2, -t * 0.13)).rg - 0.5;
    q += w * 6.0;
    float a = texture2D(uCaustic, q * 0.045 + vec2(t * 0.5, t * 0.3)).r;
    float b = texture2D(uCaustic, q * 0.031 - vec2(t * 0.35, -t * 0.42) + 0.31).r;
    float c = a * b * 4.0 + (a + b) * 0.15;
    c *= c;
    float dep = max(-p.y, 0.0);
    // shafts blur and spread with depth until only a soft glow is left
    return mix(0.45, c, exp(-dep * 0.010) * 0.97);
  }
  float sunVis(vec3 p) {
    if (uShadowP.x < 0.5) return 1.0;
    vec4 sc = uShadowMat * vec4(p, 1.0);
    vec3 s = sc.xyz * 0.5 + 0.5;
    if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0 || s.z >= 1.0) return 1.0;
    float d = texture2D(uShadowTex, s.xy).r;
    return step(s.z - uShadowP.w * 2.0, d);
  }
  void main() {
    float d = texture2D(tDepth, vUv).r;
    vec4 c = uInvProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec3 vp = c.xyz / c.w;
    vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
    vec3 ro = uCamPos;
    vec3 rd = wp - ro;
    float tMax = length(rd);
    rd /= max(tMax, 1e-4);
    if (d >= 0.99999) tMax = 1e4;
    tMax = min(tMax, uMaxDist);
    float n = uSteps;
    float dt = tMax / n;
    float j = ignN(gl_FragCoord.xy + fract(uFrame * 0.618) * 17.0);
    vec3 sum = vec3(0.0);
    float dark = 0.0, wsum = 0.0;
    float cosS = dot(rd, SUN_DIR);
    float phS = hg(cosS, 0.72) * 6.0 + 0.25;
    vec3 sext = uExt * 0.75;
    for (int i = 0; i < 64; i++) {
      if (float(i) >= n) break;
      float t = (float(i) + j) * dt;
      vec3 p = ro + rd * t;
      vec3 T = exp(-sext * t);
      // sun shafts
      if (p.y < -0.5) {
        float v = sunVis(p);
        vec3 S = sunAt(p.y);
        float sh = shaft(p);
        sum += S * T * ((v * sh - 0.42) * phS) * uVolK.x * dt;
        float w = dot(T, vec3(0.33)) * dot(S, vec3(0.33));
        dark += (1.0 - v) * w * dt; wsum += w * dt;
      }
      // the lamp
      if (uLampPos.w > 0.0) {
        vec3 L = p - uLampPos.xyz;
        float dl = length(L);
        vec3 Ld = L / max(dl, 1e-3);
        float cs = dot(Ld, uLampDir.xyz);
        // the visible beam is the hot core of the lamp: narrower than the light it throws
        float cone = smoothstep(0.9, 0.975, cs) + 0.18 * smoothstep(uLampDir.w, 0.9, cs);
        if (cone > 0.0) {
          // turbid water: the particle load varies, so the beam is grainy and streaked
          vec4 tz = texture2D(uNoiseTex, p.xz * 0.11 + p.y * 0.07 + uTime * 0.004);
          cone *= 0.45 + 1.1 * tz.r * tz.g * 2.0;
          float att = uLampPos.w / (1.0 + dl * dl * 0.010) * (1.0 - smoothstep(uLampP.x * 0.5, uLampP.x, dl));
          float ph = hg(dot(Ld, -rd), 0.55) * 3.0 + 0.12;
          sum += vec3(0.92, 0.96, 1.0) * exp(-dl * vec3(0.16, 0.036, 0.028)) * T * cone * att * ph * uVolK.y * dt;
        }
      }
      // point lights: vents, the wreck, flares, the Lantern
      for (int k = 0; k < 4; k++) {
        vec3 L = uPLp[k].xyz - p;
        float dl = length(L);
        // the glow round a light in clear deep water stays close to it
        float rs = min(uPLp[k].w * 0.08, 3.5);
        float a = max(1.0 - dl / uPLp[k].w, 0.0);
        float qd = dl * dl / (rs * rs);
        sum += uPLc[k].rgb * a / ((1.0 + qd) * (1.0 + qd * 0.2)) * exp(-sext * dl * 1.3) * T * uVolK.z * dt;
      }
    }
    gl_FragColor = vec4(sum, wsum > 0.0 ? dark / wsum : 0.0);
  }`;

// ---------------------------------------------------------------------------
// Combine: AO and the light volume onto the frame (depth aware upsample),
// and the circle of confusion for the lens into alpha.
const COMB_FS = COMMON + /* glsl */`
  uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tAO; uniform sampler2D tVol;
  uniform vec2 uHalfTexel; uniform vec4 uCam; // near, far, focus, aperture
  uniform vec4 uK; // ao on, vol on, dof on, ao strength
  uniform vec3 uExt; uniform float uVolDark;
  varying vec2 vUv;
  float lin(float d) { return (uCam.x * uCam.y) / (uCam.y - d * (uCam.y - uCam.x)); }
  void main() {
    vec3 col = texture2D(tColor, vUv).rgb;
    float d = texture2D(tDepth, vUv).r;
    float z = d >= 0.99999 ? 1e4 : lin(d);
    if (uK.x > 0.5 || uK.y > 0.5) {
      // one depth aware 4x4 gather serves both half resolution buffers: a light shaft
      // or a crease never bleeds across a silhouette, and the march's dither averages out
      float s = 0.0, ws = 0.0;
      vec4 v = vec4(0.0); float wv = 0.0;
      for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y)) + 0.5;
        vec2 o = g * uHalfTexel;
        float ds = texture2D(tDepth, vUv + o).r;
        float zs = ds >= 0.99999 ? 1e4 : lin(ds);
        float w = exp(-abs(zs - z) / (0.05 * z + 0.04));
        s += texture2D(tAO, vUv + o).r * w; ws += w;
        float wg = w * exp(-dot(g, g) * 0.3);
        v += texture2D(tVol, vUv + o) * wg; wv += wg;
      }
      if (uK.x > 0.5) {
        float ao = s / max(ws, 1e-4);
        // AO lives in the near field: far away the water has already filled the creases
        float k = exp(-z * 0.018) * uK.w;
        col *= mix(1.0, ao, k);
      }
      if (uK.y > 0.5) {
        v /= max(wv, 1e-4);
        // the shafts' dark gaps take light away but never more than most of it, and never
        // one channel alone (that would tint the gap)
        vec3 base = col * (1.0 - v.a * uVolDark);
        col = max(base + v.rgb, base * 0.28);
      }
    }
    float coc = 0.0;
    if (uK.z > 0.5) {
      // thin lens: signed blur radius in pixels, negative in front of the focus
      coc = uCam.w * (z - uCam.z) / max(z, 0.05);
      coc = clamp(coc, -1.0, 1.0);
    }
    gl_FragColor = vec4(max(col, 0.0), coc);
  }`;

// Depth of field, half resolution gather on a golden angle disc.
const DOF_FS = COMMON + /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uMaxR;
  varying vec2 vUv;
  void main() {
    vec4 c0 = texture2D(tSrc, vUv);
    float r0 = abs(c0.a) * uMaxR;
    vec3 acc = c0.rgb; float wsum = 1.0;
    const int N = 28;
    float rnd = ignN(gl_FragCoord.xy) * 6.2831853;
    for (int i = 1; i < N; i++) {
      float fi = float(i);
      float a = fi * 2.39996 + rnd;
      float r = sqrt(fi / float(N)) * uMaxR;
      vec2 o = vec2(cos(a), sin(a)) * r * uTexel;
      vec4 s = texture2D(tSrc, vUv + o);
      float rs = abs(s.a) * uMaxR;
      // a sample counts if its own blur reaches us; near blur spills over focus
      float w = smoothstep(r - 1.0, r + 0.5, max(min(rs, r0 + 2.0), s.a < 0.0 ? rs : 0.0));
      acc += s.rgb * w; wsum += w;
    }
    gl_FragColor = vec4(acc / wsum, c0.a);
  }`;

// Bloom: 13 tap downsample (first one Karis averaged), 9 tap tent upsample.
const DOWN_FS = COMMON + /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
  varying vec2 vUv;
  vec3 s(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
  float kw(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
  void main() {
    vec3 a = s(vec2(-2, 2)), b = s(vec2(0, 2)), c = s(vec2(2, 2));
    vec3 d = s(vec2(-2, 0)), e = s(vec2(0, 0)), f = s(vec2(2, 0));
    vec3 g = s(vec2(-2, -2)), h = s(vec2(0, -2)), i = s(vec2(2, -2));
    vec3 j = s(vec2(-1, 1)), k = s(vec2(1, 1)), l = s(vec2(-1, -1)), m = s(vec2(1, -1));
    vec3 o;
    if (uFirst > 0.5) {
      vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
      float w0 = kw(g0), w1 = kw(g1), w2 = kw(g2), w3 = kw(g3), w4 = kw(g4);
      o = (g0 * w0 * 0.125 + g1 * w1 * 0.125 + g2 * w2 * 0.125 + g3 * w3 * 0.125 + g4 * w4 * 0.5) / (w0 * 0.125 + w1 * 0.125 + w2 * 0.125 + w3 * 0.125 + w4 * 0.5);
      // only lights and bright highlights scatter into a halo, not every lit surface
      float lum = dot(o, vec3(0.2126, 0.7152, 0.0722));
      o *= smoothstep(0.1, 0.6, lum);
    } else {
      o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    }
    gl_FragColor = vec4(max(o, 0.0), 1.0);
  }`;
const UP_FS = COMMON + /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uK;
  varying vec2 vUv;
  vec3 s(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
  void main() {
    vec3 o = s(vec2(0)) * 4.0 + (s(vec2(-1, 0)) + s(vec2(1, 0)) + s(vec2(0, -1)) + s(vec2(0, 1))) * 2.0 + s(vec2(-1, -1)) + s(vec2(1, -1)) + s(vec2(-1, 1)) + s(vec2(1, 1));
    gl_FragColor = vec4(o / 16.0 * uK, 1.0);
  }`;

// Final: lens (chromatic fringe, depth of field mix), bloom, exposure, AgX tone
// map with a filmic look, grade, vignette, grain and dither.
const FINAL_FS = COMMON + /* glsl */`
  uniform sampler2D tSrc; uniform sampler2D tDof; uniform sampler2D tBloom;
  uniform float uExposure; uniform float uTime; uniform vec4 uLens; // ca, vignette, grain, bloom
  uniform vec4 uGrade; // saturation, contrast, warmth, dof on
  uniform vec3 uLift; uniform vec3 uGain;
  uniform float uDofMaxR; uniform float uDebug; uniform sampler2D tAO; uniform sampler2D tVol;
  varying vec2 vUv;
  vec3 agxContrast(vec3 x) {
    vec3 x2 = x * x; vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  }
  vec3 agx(vec3 c) {
    const mat3 inset = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                            0.0784335999999992, 0.878468636469772, 0.0784336,
                            0.0792237451477643, 0.0791661274605434, 0.879142973793104);
    const mat3 outset = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                             -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                             -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
    const float minEv = -12.47393, maxEv = 4.026069;
    c = inset * max(c, vec3(1e-10));
    c = clamp(log2(c), minEv, maxEv);
    c = (c - minEv) / (maxEv - minEv);
    c = agxContrast(c);
    // look: a touch of contrast and saturation (Blender's punchy is 1.35 / 1.4)
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = pow(max(c, 0.0), vec3(uGrade.y));
    float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = l2 + uGrade.x * (c - l2);
    c = outset * c;
    return clamp(c, 0.0, 1.0); // display encoded (close to sRGB)
  }
  void main() {
    vec2 uv = vUv;
    vec2 dc = uv - 0.5;
    float r2 = dot(dc, dc);
    // chromatic fringe grows toward the edges, as through a dome port
    vec2 ca = dc * r2 * uLens.x;
    vec4 c0 = texture2D(tSrc, uv);
    vec3 col = vec3(texture2D(tSrc, uv + ca).r, c0.g, texture2D(tSrc, uv - ca).b);
    if (uGrade.w > 0.5) {
      vec4 dv = texture2D(tDof, uv);
      float blur = smoothstep(0.6, 2.2, abs(c0.a) * uDofMaxR * 2.0);
      vec3 dcol = vec3(texture2D(tDof, uv + ca).r, dv.g, texture2D(tDof, uv - ca).b);
      col = mix(col, dcol, blur);
    }
    vec3 bl = texture2D(tBloom, uv).rgb;
    col += bl * uLens.w;
    col *= uExposure;
    // grade in linear light: lift the blacks toward the water, gain
    col = col * uGain + uLift;
    vec3 o = agx(col);
    if (uDebug > 0.5) {
      if (uDebug < 1.5) o = vec3(texture2D(tAO, uv).r);
      else if (uDebug < 2.5) o = abs(texture2D(tVol, uv).rgb) * 4.0;
      else if (uDebug < 3.5) o = vec3(texture2D(tVol, uv).a);
      else o = vec3(abs(c0.a));
      gl_FragColor = vec4(o, 1.0); return;
    }
    // vignette, like a housing's port falloff
    o *= 1.0 - uLens.y * smoothstep(0.1, 0.75, r2 * 1.6);
    // film grain: stronger in the mid tones, never in pure black
    float g = ignN(gl_FragCoord.xy + fract(uTime * 13.17) * 97.0) - 0.5;
    float g2 = ignN(gl_FragCoord.yx * 1.37 + fract(uTime * 7.3) * 41.0) - 0.5;
    float lum = dot(o, vec3(0.299, 0.587, 0.114));
    o += (g + g2) * uLens.z * (0.25 + lum * (1.0 - lum) * 2.0);
    o += (ignN(gl_FragCoord.xy * 1.03 + 3.1) - 0.5) / 255.0;
    gl_FragColor = vec4(o, 1.0);
  }`;

// ---------------------------------------------------------------------------
export const post = {
  on: false, w: 1, h: 1,
  main: null, depth: null, ao: null, vol: null, comb: null, dof: null, mips: [],
  shadow: null, shadowCam: null, focus: 6, exposure: 1,
  grade: { sat: 1.05, con: 1.3, lift: new THREE.Vector3(0, 0, 0), gain: new THREE.Vector3(1, 1, 1) },
  lens: { ca: 0.005, vig: 0.38, grain: 0.03, bloom: 0.065 },
  volK: new THREE.Vector4(0.03, 0.09, 0.008, 1), aoK: 0.9, volDark: 0.3, debug: 0,
  dofAperture: 0.24, dofMaxR: 7,
};
let M = {};

export function initPost(renderer) {
  // HDR needs float colour buffers; without them the materials tone map themselves
  const gl = renderer.getContext();
  const ok = renderer.capabilities.isWebGL2 && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  if (!ok || !Q.post) { U.uPost.value = 0; post.on = false; return post; }
  post.on = true;
  U.uPost.value = 1;
  const S = (k, v) => ({ value: v });
  M.ao = pass(AO_FS, { uRes: S(0, new THREE.Vector2()), tDepth: S(0, null), uInvProj: S(0, new THREE.Matrix4()), uProj: S(0, new THREE.Matrix4()), uTexel: S(0, new THREE.Vector2()), uRadius: S(0, 0.9), uFrame: U.uFrame });
  M.vol = pass(VOL_FS, {
    uRes: S(0, new THREE.Vector2()), tDepth: S(0, null), uInvProj: S(0, new THREE.Matrix4()), uCamWorld: S(0, new THREE.Matrix4()),
    uTime: U.uTime, uCamPos: U.uCamPos, uExt: U.uExt, uSunK: U.uSunK, uFrame: U.uFrame, uCaustic: U.uCaustic, uNoiseTex: U.uNoiseTex,
    uShadowTex: U.uShadowTex, uShadowMat: U.uShadowMat, uShadowP: U.uShadowP,
    uLampPos: U.uLampPos, uLampDir: U.uLampDir, uLampP: U.uLampP, uPLp: U.uPLp, uPLc: U.uPLc,
    uSteps: S(0, Q.volSteps), uMaxDist: S(0, 90), uVolK: S(0, post.volK),
  });
  M.comb = pass(COMB_FS, {
    uRes: S(0, new THREE.Vector2()), tColor: S(0, null), tDepth: S(0, null), tAO: S(0, null), tVol: S(0, null),
    uHalfTexel: S(0, new THREE.Vector2()), uCam: S(0, new THREE.Vector4()), uK: S(0, new THREE.Vector4()), uExt: U.uExt, uVolDark: S(0, 0.3),
  });
  M.dof = pass(DOF_FS, { uRes: S(0, new THREE.Vector2()), tSrc: S(0, null), uTexel: S(0, new THREE.Vector2()), uMaxR: S(0, post.dofMaxR) });
  M.down = pass(DOWN_FS, { uRes: S(0, new THREE.Vector2()), tSrc: S(0, null), uTexel: S(0, new THREE.Vector2()), uFirst: S(0, 0) });
  M.up = pass(UP_FS, { uRes: S(0, new THREE.Vector2()), tSrc: S(0, null), uTexel: S(0, new THREE.Vector2()), uK: S(0, 1) }, { add: true });
  M.final = pass(FINAL_FS, {
    uRes: S(0, new THREE.Vector2()), tSrc: S(0, null), tDof: S(0, null), tBloom: S(0, null), uExposure: S(0, 1), uTime: U.uTime,
    uLens: S(0, new THREE.Vector4()), uGrade: S(0, new THREE.Vector4()), uLift: S(0, new THREE.Vector3()), uGain: S(0, new THREE.Vector3(1, 1, 1)), uDofMaxR: S(0, post.dofMaxR),
    uDebug: S(0, 0), tAO: S(0, null), tVol: S(0, null),
  });
  if (Q.shadows) {
    const sz = Q.shadowSize;
    const dt = new THREE.DepthTexture(sz, sz, THREE.FloatType);
    dt.minFilter = dt.magFilter = THREE.NearestFilter;
    post.shadow = new THREE.WebGLRenderTarget(sz, sz, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: true, depthTexture: dt, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    post.shadowCam = new THREE.OrthographicCamera(-40, 40, 40, -40, 1, 320);
    post.shadowCam.layers.set(1);
    U.uShadowTex.value = dt;
  }
  return post;
}

export function sizePost(w, h) {
  if (!post.on) return;
  post.w = w; post.h = h;
  const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
  if (!post.main) {
    post.depth = new THREE.DepthTexture(w, h, THREE.FloatType);
    post.main = rt(w, h, { depth: true, samples: Q.msaa, depthTexture: post.depth });
    post.comb = rt(w, h);
    post.ao = rt(hw, hh, { type: THREE.UnsignedByteType });
    post.vol = rt(hw, hh);
    post.dof = rt(hw, hh);
    for (let i = 0; i < Q.bloomLevels; i++) post.mips.push(rt(1, 1));
  }
  post.main.setSize(w, h);
  post.comb.setSize(w, h);
  post.ao.setSize(hw, hh); post.vol.setSize(hw, hh); post.dof.setSize(hw, hh);
  let mw = w, mh = h;
  for (const m of post.mips) { mw = Math.max(1, Math.ceil(mw / 2)); mh = Math.max(1, Math.ceil(mh / 2)); m.setSize(mw, mh); }
}

function blit(renderer, mat, target) {
  fsMesh.material = mat;
  renderer.setRenderTarget(target);
  renderer.render(fsScene, fsCam);
}

// Sun shadow map: an orthographic view down the sun around the diver, snapped to texels.
const sv = new THREE.Vector3(), sf = new THREE.Vector3();
const SUN = new THREE.Vector3(0.25, 1.0, 0.15).normalize();
export function renderShadow(renderer, scene, focus, depth) {
  const on = post.on && post.shadow && depth < 190;
  U.uShadowP.value.x = on ? 1 : 0;
  if (!on) return;
  const cam = post.shadowCam;
  const R = depth < 80 ? 34 : 46;
  cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R;
  cam.near = 1; cam.far = 260;
  cam.updateProjectionMatrix();
  // snap the centre to whole texels in light space to stop shimmering
  const texel = 2 * R / Q.shadowSize;
  cam.position.set(0, 0, 0); cam.lookAt(-SUN.x, -SUN.y, -SUN.z); cam.updateMatrixWorld();
  sv.copy(focus).applyMatrix4(cam.matrixWorldInverse);
  sv.x = Math.round(sv.x / texel) * texel; sv.y = Math.round(sv.y / texel) * texel;
  sv.applyMatrix4(cam.matrixWorld);
  cam.position.copy(sv).addScaledVector(SUN, 150);
  cam.updateMatrixWorld();
  U.uShadowMat.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  U.uShadowP.value.set(1, 1 / Q.shadowSize, cam.far - cam.near, 0.06 / (cam.far - cam.near));
  U.uShadowP.value.x = 0; // materials must not sample the map while it is being drawn
  U.uShadowPass.value = 1;
  renderer.setRenderTarget(post.shadow);
  renderer.setClearColor(0xffffff, 1);
  renderer.clear(true, true, false);
  renderer.render(scene, cam);
  U.uShadowPass.value = 0;
  U.uShadowP.value.x = 1;
}

export function renderPost(renderer, scene, camera, opt) {
  if (!post.on) {
    U.uPrevOn.value = 0;
    renderer.setRenderTarget(null); renderer.render(scene, camera);
    if (opt.overlay) { const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(opt.overlay, camera); renderer.autoClear = ac; }
    return;
  }
  U.uFrame.value = (U.uFrame.value + 1) % 1024;
  const w = post.w, h = post.h;
  // the last frame's image, for anything that bends what is behind it
  U.uPrevTex.value = post.comb.texture; U.uPrevOn.value = post.combReady ? 1 : 0; U.uScreen.value.set(w, h);
  renderer.setRenderTarget(post.main);
  renderer.setClearColor(0x000000, 1);
  renderer.clear(true, true, false);
  renderer.render(scene, camera);
  const near = camera.near, far = camera.far;
  const halfTexel = new THREE.Vector2(1 / Math.ceil(w / 2), 1 / Math.ceil(h / 2));
  // ambient occlusion
  if (Q.ao) {
    const u = M.ao.uniforms;
    u.tDepth.value = post.depth; u.uInvProj.value.copy(camera.projectionMatrixInverse); u.uProj.value.copy(camera.projectionMatrix);
    u.uTexel.value.set(1 / w, 1 / h); u.uRes.value.set(w, h);
    blit(renderer, M.ao, post.ao);
  }
  // light in the water
  const volOn = Q.vol && opt.vol;
  if (volOn) {
    const u = M.vol.uniforms;
    u.tDepth.value = post.depth; u.uInvProj.value.copy(camera.projectionMatrixInverse); u.uCamWorld.value.copy(camera.matrixWorld);
    u.uRes.value.set(w / 2, h / 2); u.uMaxDist.value = opt.volDist || 90;
    blit(renderer, M.vol, post.vol);
  }
  // combine
  {
    const u = M.comb.uniforms;
    u.tColor.value = post.main.texture; u.tDepth.value = post.depth; u.tAO.value = post.ao.texture; u.tVol.value = post.vol.texture;
    u.uHalfTexel.value.copy(halfTexel); u.uRes.value.set(w, h);
    u.uCam.value.set(near, far, opt.focus || 6, Q.dof ? post.dofAperture * (opt.ap || 1) : 0);
    u.uK.value.set(Q.ao ? 1 : 0, volOn ? 1 : 0, Q.dof ? 1 : 0, post.aoK);
    u.uVolDark.value = post.volDark;
    blit(renderer, M.comb, post.comb);
    post.combReady = true;
  }
  if (Q.dof) {
    const u = M.dof.uniforms;
    u.tSrc.value = post.comb.texture; u.uTexel.value.set(1 / w, 1 / h); u.uMaxR.value = post.dofMaxR * 2;
    blit(renderer, M.dof, post.dof);
  }
  // things already drawn as the lens sees them (out of focus specks at the port):
  // added after the depth of field so it does not blur them a second time
  if (opt.overlay) {
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(post.comb); renderer.render(opt.overlay, camera);
    if (Q.dof) { renderer.setRenderTarget(post.dof); renderer.render(opt.overlay, camera); }
    renderer.autoClear = ac;
  }
  // bloom pyramid
  {
    let src = post.comb.texture, sw = w, sh = h;
    const d = M.down.uniforms;
    for (let i = 0; i < post.mips.length; i++) {
      d.tSrc.value = src; d.uTexel.value.set(1 / sw, 1 / sh); d.uFirst.value = i === 0 ? 1 : 0;
      blit(renderer, M.down, post.mips[i]);
      src = post.mips[i].texture; sw = post.mips[i].width; sh = post.mips[i].height;
    }
    const u = M.up.uniforms;
    for (let i = post.mips.length - 1; i > 0; i--) {
      const s = post.mips[i];
      // the wide levels weigh more: water scatters light forward into a broad halo round every source
      u.tSrc.value = s.texture; u.uTexel.value.set(1 / s.width, 1 / s.height); u.uK.value = i >= 3 ? 1.15 : 1.0;
      blit(renderer, M.up, post.mips[i - 1]);
    }
  }
  // final
  {
    const u = M.final.uniforms;
    u.tSrc.value = post.comb.texture; u.tDof.value = post.dof.texture; u.tBloom.value = post.mips[0].texture;
    u.uExposure.value = opt.exposure; u.uRes.value.set(w, h);
    const L = post.lens, Gr = post.grade;
    u.uLens.value.set(L.ca, L.vig, L.grain, L.bloom * (opt.bloomK || 1) / post.mips.length);
    u.uGrade.value.set(Gr.sat, Gr.con, 0, Q.dof ? 1 : 0);
    u.uLift.value.copy(Gr.lift); u.uGain.value.copy(Gr.gain);
    // the camera's white balance: in the dark it is set for the lights, so what they
    // reach keeps some of its red
    if (opt.wb) u.uGain.value.multiply(opt.wb);
    u.uDofMaxR.value = post.dofMaxR;
    u.uDebug.value = post.debug || 0; u.tAO.value = post.ao.texture; u.tVol.value = post.vol.texture;
    blit(renderer, M.final, null);
  }
}
