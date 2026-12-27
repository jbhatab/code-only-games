// Post processing. The scene renders into a multisampled half float target with
// a depth texture. From there: screen space ambient occlusion at half size, a
// bloom chain, and one final pass that does the camera: reprojected per pixel
// motion blur (cars masked out through the alpha channel), occlusion, bloom,
// depth of field for the photo moments, exposure, the AgX filmic curve,
// grading, lens rain, chromatic fringe, sun ghosts, vignette and grain.
import * as THREE from 'three';

const fsVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// shared helpers for passes that read depth
const depthPars = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uInvProj;
vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

// Ambient occlusion: a ring of samples around each pixel in view space,
// normals rebuilt from depth, normalised horizon style falloff.
const aoFrag = /* glsl */ `
${depthPars}
uniform vec2 uRes;      // full size
uniform float uProjY;   // projection[1][1]
uniform float uRadius, uFar;
uniform float uFrame;
varying vec2 vUv;
void main() {
  // a half size pixel sits on the corner of four full size depth texels: snap to one texel's centre,
  // or the neighbour reads below can land on the same texel and the rebuilt normal breaks into lines
  vec2 t = 1.0 / uRes;
  vec2 uv0 = (floor(vUv * uRes) + 0.5) * t;
  vec3 P = viewPos(uv0);
  float z = -P.z;
  if (z > uFar) { gl_FragColor = vec4(1.0); return; }
  vec3 xa = viewPos(uv0 + vec2(t.x, 0.0)), xb = viewPos(uv0 - vec2(t.x, 0.0));
  vec3 ya = viewPos(uv0 + vec2(0.0, t.y)), yb = viewPos(uv0 - vec2(0.0, t.y));
  vec3 dx = abs(xa.z - P.z) < abs(P.z - xb.z) ? xa - P : P - xb;
  vec3 dy = abs(ya.z - P.z) < abs(P.z - yb.z) ? ya - P : P - yb;
  vec3 N = normalize(cross(dx, dy));
  float R = uRadius * (0.6 + z * 0.012);
  float rPx = min(R * uProjY * 0.5 * uRes.y / z, 90.0);
  float ang = ign(gl_FragCoord.xy + uFrame * 7.0) * 6.2831853;
  float occ = 0.0;
  const int NS = 12;
  for (int i = 0; i < NS; i++) {
    float fi = (float(i) + 0.5) / float(NS);
    float a = ang + float(i) * 2.39996;
    vec2 off = vec2(cos(a), sin(a)) * (fi * fi * rPx + 1.0) * t;
    vec3 S = viewPos(uv0 + off);
    vec3 v = S - P;
    float l = length(v);
    float c = dot(N, v) / max(l, 1e-4);
    occ += clamp(c - 0.2, 0.0, 1.0) * 1.25 * (1.0 - smoothstep(R * 0.55, R, l));
  }
  float ao = 1.0 - occ / float(NS) * 1.9;
  ao = clamp(ao, 0.0, 1.0);
  ao *= ao;
  // fade out with distance
  ao = mix(ao, 1.0, smoothstep(uFar * 0.6, uFar, z));
  gl_FragColor = vec4(ao, 0.0, 0.0, 1.0);
}`;

// depth aware blur of the half size occlusion
const aoBlurFrag = /* glsl */ `
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear, uFarC;
varying vec2 vUv;
float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNear * uFarC / (uFarC + uNear - z * (uFarC - uNear)); }
vec2 dsnap(vec2 uv) { vec2 ds = vec2(textureSize(tDepth, 0)); return (floor(uv * ds) + 0.5) / ds; }
void main() {
  float z0 = lin(texture2D(tDepth, dsnap(vUv)).r);
  // the surface's own depth slope, so a ground seen at a grazing angle still blurs up and down
  float zr = lin(texture2D(tDepth, dsnap(vUv + vec2(uTexel.x, 0.0))).r), zl = lin(texture2D(tDepth, dsnap(vUv - vec2(uTexel.x, 0.0))).r);
  float zu = lin(texture2D(tDepth, dsnap(vUv + vec2(0.0, uTexel.y))).r), zd = lin(texture2D(tDepth, dsnap(vUv - vec2(0.0, uTexel.y))).r);
  float gx = abs(zr - z0) < abs(z0 - zl) ? zr - z0 : z0 - zl;
  float gy = abs(zu - z0) < abs(z0 - zd) ? zu - z0 : z0 - zd;
  float s = 0.0, w = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 uv = vUv + vec2(float(i), float(j)) * uTexel;
    float z = lin(texture2D(tDepth, dsnap(uv)).r);
    float zp = z0 + gx * float(i) + gy * float(j);
    float wk = exp(-abs(z - zp) / (0.02 * z0 + 0.05)) * (1.0 - 0.1 * float(i * i + j * j) / 8.0);
    s += texture2D(tAO, uv).r * wk; w += wk;
  }
  gl_FragColor = vec4(s / max(w, 1e-4), 0.0, 0.0, 1.0);
}`;

const downFrag = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  vec3 b = texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  vec3 d = texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  vec3 e = texture2D(tSrc, vUv).rgb;
  vec3 col = (a + b + c + d) * 0.125 + e * 0.5;
  if (uThreshold > 0.0) {
    float l = max(col.r, max(col.g, col.b));
    float k = clamp((l - uThreshold) / max(l, 0.0001), 0.0, 1.0);
    col *= k / (1.0 + l * 0.05);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const upFrag = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uScatter;
varying vec2 vUv;
void main() {
  vec3 col = texture2D(tSrc, vUv + uTexel * vec2(-1.0, 0.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(1.0, 0.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(0.0, -1.0)).rgb;
  col += texture2D(tSrc, vUv + uTexel * vec2(0.0, 1.0)).rgb;
  gl_FragColor = vec4(col * 0.25 * uScatter, 1.0);
}`;

const finalFrag = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tAO;
uniform sampler2D tBloom;
uniform sampler2D uNoise;
uniform float uExposure, uBloom, uTime, uRain, uSpeed, uFlash, uVignette, uSat, uContrast, uGrain, uFade;
uniform float uMotion, uAOAmt, uCA, uDof, uFocus, uFocusRange, uUseAO, uUseMB;
uniform vec3 uLift, uGain;
uniform vec2 uRes;
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform float uHeat;
uniform vec2 uWc[4];
uniform vec4 uWb[4];
uniform float uWs[4];
uniform mat4 uInvViewProj, uPrevVP, uCurVP;
uniform float uNear, uFarC;
varying vec2 vUv;

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNear * uFarC / (uFarC + uNear - z * (uFarC - uNear)); }

// AgX, the filmic curve Blender uses: soft highlight roll off, hue stable
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x; vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 color) {
  const mat3 toRec = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 fromRec = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  const float minEv = -12.47393, maxEv = 4.026069;
  color = toRec * color;
  color = inset * color;
  color = max(color, 1e-10);
  color = log2(color);
  color = (color - minEv) / (maxEv - minEv);
  color = clamp(color, 0.0, 1.0);
  color = agxContrast(color);
  color = outset * color;
  color = pow(max(vec3(0.0), color), vec3(2.2));
  color = fromRec * color;
  return clamp(color, 0.0, 1.0);
}

// Rain on the lens: small round drops that sit, slide and leave trails.
vec3 lensRain(vec2 uv, float amt) {
  if (amt < 0.01) return vec3(0.0);
  float aspect = uRes.x / uRes.y;
  vec2 offs = vec2(0.0);
  float mask = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    float cells = 6.0 + fl * 5.0;
    vec2 p = uv * vec2(aspect, 1.0) * cells;
    p.y += uTime * (0.05 + fl * 0.04);
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    float r = h21(id + fl * 7.13);
    if (r < 1.0 - amt * 0.5) continue;
    float r2 = h21(id * 1.7 + 3.1);
    float slide = step(0.65, r2);
    float t = fract(uTime * (0.2 + r * 0.3) + r * 10.0);
    float y = mix((r2 - 0.5) * 0.5, 0.35 - 0.7 * t, slide);
    vec2 dp = f - vec2((r - 0.5) * 0.6, y);
    float d = length(dp);
    float size = (0.07 + r2 * 0.07) * (1.0 - fl * 0.3);
    float drop = smoothstep(size, size * 0.7, d);
    float trail = slide * smoothstep(0.02, 0.0, abs(dp.x)) * smoothstep(0.0, 0.05, dp.y) * (1.0 - smoothstep(0.05, 0.45, dp.y)) * 0.6;
    offs += -dp / size * drop * 0.035 + vec2(0.0, 0.004) * trail;
    mask = max(mask, max(drop, trail * 0.5));
  }
  return vec3(offs, mask);
}

void main() {
  vec2 uv = vUv;
  vec3 lr = lensRain(uv, uRain);
  vec2 suv = uv + lr.xy;
  float d0 = texture2D(tDepth, suv).r;
  float z0 = lin(d0);
  // heat shimmer: the air over hot far ground wobbles (never the sky, never the cars)
  if (uHeat > 0.01 && d0 < 0.99999) {
    float hz = smoothstep(90.0, 400.0, z0) * uHeat;
    if (hz > 0.01) {
      vec2 hq = vec2(suv.x * 26.0, suv.y * 140.0 - uTime * 2.6);
      float w1 = texture2D(uNoise, hq * 0.031).r - 0.5, w2 = texture2D(uNoise, hq * 0.083 + 0.4).g - 0.5;
      vec2 off = vec2(w1 * 0.4, w1 + w2 * 0.6) * 0.0022 * hz;
      float dn = texture2D(tDepth, suv + off).r;
      if (dn < 0.99999 && lin(dn) > 80.0) { suv += off; d0 = dn; z0 = lin(dn); }
    }
  }
  vec4 c0 = texture2D(tScene, suv);
  vec3 col = c0.rgb;
  float jit = ign(gl_FragCoord.xy + fract(uTime * 7.1) * 61.0);
  // chromatic fringe toward the edges of the frame
  vec2 dc = suv - 0.5;
  if (uCA > 0.0) {
    vec2 ca = dc * dot(dc, dc) * uCA;
    col.r = texture2D(tScene, suv + ca).r;
    col.b = texture2D(tScene, suv - ca).b;
  }
  // motion blur: where did this point sit on screen one tick ago?
  if (uUseMB > 0.5 && uMotion > 0.0) {
    float dd = min(d0, 0.99995);
    vec4 wp = uInvViewProj * vec4(suv * 2.0 - 1.0, dd * 2.0 - 1.0, 1.0);
    wp /= wp.w;
    vec4 pc = uPrevVP * wp; vec4 cc = uCurVP * wp;
    vec2 vel = (cc.xy / cc.w - pc.xy / pc.w) * 0.5 * uMotion;
    float still = smoothstep(0.6, 0.9, c0.a);
    vel *= still; // cars carry alpha 0 and wheels 0.4: they move with the camera
    float vl = length(vel);
    if (vl > 0.032) vel *= 0.032 / vl;
    if (length(vel * uRes) > 0.75) {
      vec3 acc = col; float wsum = 1.0;
      for (int i = 0; i < 12; i++) {
        float t = (float(i) + jit) / 12.0 - 0.5;
        vec4 s = texture2D(tScene, suv - vel * t);
        // never smear the cars into the land behind them
        float w = mix(1.0, smoothstep(0.6, 0.9, s.a), still);
        acc += s.rgb * w; wsum += w;
      }
      col = acc / wsum;
    }
  }
  // spinning wheels: blur along the arc each point travels round its own axle, in the wheel's plane
  if (abs(c0.a - 0.4) < 0.15) {
    for (int k = 0; k < 4; k++) {
      if (uWs[k] < 0.03) continue;
      mat2 Bw = mat2(uWb[k].xy, uWb[k].zw);
      float det = Bw[0][0] * Bw[1][1] - Bw[1][0] * Bw[0][1];
      if (abs(det) < 1e-9) continue;
      vec2 q = inverse(Bw) * (suv - uWc[k]);
      if (dot(q, q) > 1.08) continue;
      vec3 acc = vec3(0.0); float ws = 0.0;
      for (int i = 0; i < 14; i++) {
        float t = ((float(i) + jit) / 14.0 - 0.5) * uWs[k];
        float ct = cos(t), st = sin(t);
        vec2 su = uWc[k] + Bw * vec2(ct * q.x - st * q.y, st * q.x + ct * q.y);
        vec4 sm = texture2D(tScene, su);
        float w = 1.0 - step(0.15, abs(sm.a - 0.4));
        acc += sm.rgb * w; ws += w;
      }
      if (ws > 0.5) col = acc / ws;
      break;
    }
  }
  // depth of field for the photo moments: a soft gather on a golden spiral
  if (uDof > 0.0) {
    float coc = clamp(abs(z0 - uFocus) / max(uFocusRange, 0.01) - 0.15, 0.0, 1.0) * uDof;
    if (coc > 0.02) {
      vec3 acc = col; float wsum = 1.0;
      float rr = coc * 9.0 / uRes.y;
      for (int i = 0; i < 16; i++) {
        float fi = (float(i) + 0.5) / 16.0;
        float a = float(i) * 2.39996 + jit * 6.28;
        vec2 o = vec2(cos(a), sin(a)) * sqrt(fi) * rr * vec2(uRes.y / uRes.x, 1.0);
        vec2 suv2 = suv + o;
        float zs = lin(texture2D(tDepth, suv2).r);
        float cs = clamp(abs(zs - uFocus) / max(uFocusRange, 0.01) - 0.15, 0.0, 1.0);
        float w = zs < z0 ? cs : 1.0; // sharp foreground does not bleed
        acc += texture2D(tScene, suv2).rgb * w; wsum += w;
      }
      col = acc / wsum;
    }
  }
  // ambient occlusion (soft, never on the sky)
  if (uUseAO > 0.5) {
    float ao = texture2D(tAO, suv).r;
    ao = mix(1.0, ao, uAOAmt * step(d0, 0.99999) * mix(0.45, 1.0, step(0.5, c0.a)));
    col *= ao;
  }
  vec3 bloom = texture2D(tBloom, suv).rgb;
  col += bloom * uBloom;
  col += lr.z * (bloom * 0.5 + vec3(0.01));
  // lens ghosts from the sun
  if (uSun.z > 0.01) {
    vec2 sp = uSun.xy;
    vec2 axis = vec2(0.5) - sp;
    vec2 a2 = vec2(uRes.x / uRes.y, 1.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float k = 0.45 + fi * 0.42;
      vec2 gp = sp + axis * k * 2.0;
      float r = length((uv - gp) * a2);
      float rad = 0.03 + fi * 0.025;
      float g = smoothstep(rad, rad * 0.6, r) * (0.05 - fi * 0.008);
      col += uSunCol * g * uSun.z * vec3(1.0 - fi * 0.15, 0.85, 0.7 + fi * 0.1);
    }
    float rs = length((uv - sp) * a2);
    col += uSunCol * uSun.z * (exp(-rs * 6.0) * 0.12 + exp(-abs(uv.y - sp.y) * 110.0) * exp(-abs(uv.x - sp.x) * 3.0) * 0.06);
    // veiling glare: the whole lens lifts a little when the sun is in it, most near the sun
    col += uSunCol * uSun.z * (exp(-rs * 1.6) * 0.035 + 0.006);
    // a faint six point star from the aperture blades
    vec2 sd = (uv - sp) * a2;
    float ang = atan(sd.y, sd.x);
    float star = pow(abs(cos(ang * 3.0 + 0.3)), 60.0) * exp(-rs * 7.0);
    col += uSunCol * uSun.z * star * 0.22;
  }
  col *= uExposure;
  col += uFlash * vec3(0.5, 0.55, 0.7) * 0.12;
  col = agx(col);
  // grade: lift and gain, saturation, contrast (display referred)
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = (col - 0.5) * uContrast + 0.5;
  col = col * uGain + uLift * (1.0 - col);
  col = clamp(col, 0.0, 1.0);
  // vignette, gentle and round
  vec2 vv = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  col *= 1.0 - uVignette * smoothstep(0.25, 1.1, length(vv));
  // film grain: finer in the highlights, plus dither against banding
  float gn = h21(uv * uRes + fract(uTime * 13.7) * 100.0) - 0.5;
  col += gn * uGrain * (1.2 - l * 0.6);
  col += (jit - 0.5) / 255.0;
  col *= uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Post {
  constructor(renderer, q) {
    this.r = renderer;
    this.q = q;
    this.levels = q.phone ? 4 : 5;
    this.useAO = q.ao;
    this.aoScale = q.phone ? 0.35 : 0.5;
    const hf = THREE.HalfFloatType;
    const depthTexture = new THREE.DepthTexture(4, 4);
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: hf, samples: q.msaa, depthBuffer: true, stencilBuffer: false, depthTexture });
    this.scene.texture.minFilter = THREE.LinearFilter;
    this.depth = depthTexture;
    this.mips = [];
    for (let i = 0; i < this.levels; i++) {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: hf, depthBuffer: false });
      rt.texture.minFilter = THREE.LinearFilter;
      this.mips.push(rt);
    }
    this.aoRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.aoRT2 = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, depthBuffer: false });
    for (const rt of [this.aoRT, this.aoRT2]) { rt.texture.minFilter = THREE.LinearFilter; rt.texture.magFilter = THREE.LinearFilter; }
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.quad);
    const noDepth = { depthTest: false, depthWrite: false };
    this.down = new THREE.ShaderMaterial({ vertexShader: fsVert, fragmentShader: downFrag, uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } }, ...noDepth });
    this.up = new THREE.ShaderMaterial({ vertexShader: fsVert, fragmentShader: upFrag, uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uScatter: { value: 1 } }, ...noDepth, blending: THREE.AdditiveBlending, transparent: true });
    this.ao = new THREE.ShaderMaterial({
      vertexShader: fsVert, fragmentShader: aoFrag, ...noDepth,
      uniforms: { tDepth: { value: depthTexture }, uInvProj: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() }, uProjY: { value: 1 }, uRadius: { value: 1.6 }, uFar: { value: 160 }, uFrame: { value: 0 } },
    });
    this.aoBlur = new THREE.ShaderMaterial({
      vertexShader: fsVert, fragmentShader: aoBlurFrag, ...noDepth,
      uniforms: { tAO: { value: this.aoRT.texture }, tDepth: { value: depthTexture }, uTexel: { value: new THREE.Vector2() }, uNear: { value: 0.4 }, uFarC: { value: 7000 } },
    });
    this.final = new THREE.ShaderMaterial({
      vertexShader: fsVert,
      fragmentShader: finalFrag,
      uniforms: {
        tScene: { value: this.scene.texture }, tDepth: { value: depthTexture }, tAO: { value: this.aoRT2.texture }, tBloom: { value: null }, uNoise: { value: null },
        uExposure: { value: 1 }, uBloom: { value: 0.06 }, uTime: { value: 0 }, uRain: { value: 0 },
        uSpeed: { value: 0 }, uFlash: { value: 0 }, uVignette: { value: 0.3 }, uSat: { value: 1.05 }, uContrast: { value: 1.05 },
        uGrain: { value: 0.022 }, uFade: { value: 1 },
        uMotion: { value: 0.7 }, uAOAmt: { value: 0.85 }, uCA: { value: q.phone ? 0 : 0.006 }, uDof: { value: 0 }, uFocus: { value: 8 }, uFocusRange: { value: 6 },
        uUseAO: { value: q.ao ? 1 : 0 }, uUseMB: { value: q.mb ? 1 : 0 },
        uLift: { value: new THREE.Vector3(0.0, 0.0, 0.0) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
        uRes: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() }, uHeat: { value: 0 },
        uWc: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) }, uWb: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uWs: { value: [0, 0, 0, 0] },
        uInvViewProj: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() }, uCurVP: { value: new THREE.Matrix4() },
        uNear: { value: 0.4 }, uFarC: { value: 7000 },
      },
      ...noDepth,
    });
    this.u = this.final.uniforms;
    this.w = 0; this.h = 0;
    this.frame = 0;
  }

  setSize(w, h) {
    w = Math.max(4, Math.floor(w)); h = Math.max(4, Math.floor(h));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.scene.setSize(w, h);
    let mw = w, mh = h;
    for (let i = 0; i < this.levels; i++) {
      mw = Math.max(2, Math.floor(mw / 2)); mh = Math.max(2, Math.floor(mh / 2));
      this.mips[i].setSize(mw, mh);
    }
    const aw = Math.max(2, Math.floor(w * this.aoScale)), ah = Math.max(2, Math.floor(h * this.aoScale));
    this.aoRT.setSize(aw, ah); this.aoRT2.setSize(aw, ah);
    this.u.uRes.value.set(w, h);
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.fsScene, this.cam);
  }

  // camera: the drawn camera. prevVP, curVP: view projection of the camera one
  // tick ago and now, for the motion blur.
  render(scene, camera) {
    const r = this.r;
    this.frame++;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const u = this.u;
    u.uNear.value = camera.near; u.uFarC.value = camera.far;
    u.uInvViewProj.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    // occlusion
    if (this.useAO) {
      const a = this.ao.uniforms;
      a.uInvProj.value.copy(camera.projectionMatrixInverse);
      a.uRes.value.set(this.w, this.h);
      a.uProjY.value = camera.projectionMatrix.elements[5];
      a.uFrame.value = this.frame % 64;
      this.pass(this.ao, this.aoRT);
      const b = this.aoBlur.uniforms;
      b.uTexel.value.set(1 / this.aoRT.width, 1 / this.aoRT.height);
      b.uNear.value = camera.near; b.uFarC.value = camera.far;
      this.pass(this.aoBlur, this.aoRT2);
    }
    // bloom: threshold into the first mip, down the chain, then back up
    let src = this.scene.texture, sw = this.w, sh = this.h;
    for (let i = 0; i < this.levels; i++) {
      this.down.uniforms.tSrc.value = src;
      this.down.uniforms.uTexel.value.set(1 / sw, 1 / sh);
      this.down.uniforms.uThreshold.value = i === 0 ? this.bloomThreshold || 0.0 : 0;
      this.pass(this.down, this.mips[i]);
      src = this.mips[i].texture; sw = this.mips[i].width; sh = this.mips[i].height;
    }
    r.autoClear = false;
    for (let i = this.levels - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.up.uniforms.uScatter.value = 0.9;
      this.pass(this.up, this.mips[i - 1]);
    }
    r.autoClear = true;
    u.tBloom.value = this.mips[0].texture;
    this.pass(this.final, null);
  }
}
