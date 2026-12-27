// The air: one half resolution pass that marches every view ray through it. Near the camera it walks the
// haze through the sun's shadow map, so the Warden and the ruins cut real shafts of light through it; where
// the ray reaches the sea of cloud it marches the cloud volume itself, lit by the low sun with multiple
// scattering and a sky ambient; past that the haze is integrated analytically. Output: light scattered
// toward the eye (rgb) and what survives of the scene behind it (a).
import { PARS, ATMO } from './look.js';

export const ATMO_FRAG = (q) => /* glsl */ `
${PARS}
${ATMO}
uniform sampler2D tDepth;
uniform highp sampler3D uCloud;
uniform highp sampler3D uCloudD;
uniform sampler2D uWeather;
uniform mat4 uInvVP;
uniform vec2 uNF;
uniform vec4 uCl;      // cloud base, sea top, tower height, density
uniform vec2 uWind;
uniform float uShaft;
uniform vec2 uHalfRes;
uniform sampler2D tHist;
uniform mat4 uPrevVP;
uniform float uHistOn;
uniform float uFrame;
varying vec2 vUv;

#define HAZE_STEPS ${q.hazeSteps}
#define CLOUD_STEPS ${q.cloudSteps}
#define LIGHT_STEPS ${q.lightSteps}
#define TOWER_STEPS ${q.towerSteps}

float remap(float v, float lo, float hi, float a, float b) { return a + (v - lo) / (hi - lo) * (b - a); }

float gCell = 0.0;
// the main march sees only the sea; the towers are marched on their own, over the ring they stand in
bool gTowers = false;
bool gDet = true;
float gSea = 0.0;
// (the weather map has mips: the marches diverge, so a pixel's neighbours sample far from it and the implicit
// level of detail would jump to a blurred mip; every lookup takes the full level)
float seaTopAt(vec2 xz, out float cov) {
  vec4 w = textureLod(uWeather, (xz + uWind * uTime) / 5200.0, 0.0);
  cov = w.r;
  float far = smoothstep(220.0, 900.0, length(xz));
  // the sea's own swell: broad domes and troughs, so a low sun lights one side of every head
  vec4 w2 = textureLod(uWeather, (xz + uWind * uTime * 0.7) / 1300.0 + 0.37, 0.0);
  float top = uCl.y + w.g * uCl.z * far + (w.b - 0.5) * 22.0 + far * 18.0 * w.r + (w2.g - 0.5) * 34.0 + (w2.b - 0.5) * 16.0;
  // farther out, sparse cells of towering cumulus stand up out of the sea, 360 to 720 m
  // (a ring 0.9 to 1.9 km out: near enough for the march to resolve from anywhere the camera goes)
  gSea = top;
  if (!gTowers) { gCell = 0.0; return top; }
  float rr = length(xz);
  float tw = smoothstep(850.0, 1150.0, rr) * (1.0 - smoothstep(1650.0, 1950.0, rr));
  vec4 w3 = textureLod(uWeather, (xz + uWind * uTime * 0.5) / 3400.0 + 0.71, 0.0);
  float cell = smoothstep(0.55, 0.86, w3.r) * tw;
  // (solid through the whole dome: its outline is the dome's and the noise's, not a thinning toward the rim)
  gCell = smoothstep(0.0, 0.25, cell);
  cov = max(cov, gCell);
  // a dome over the cell; the 3D noise then carves its crown and flanks into heads
  return top + pow(cell, 0.6) * (280.0 + 320.0 * w3.g);
}

float cloudDen(vec3 p, bool detail) {
  float cov;
  float top = seaTopAt(p.xz, cov);
  // a tower's flanks bulge and pinch with height: its outline at each level is pushed by a broad noise
  if (gCell > 0.01) {
    // (the bulges change faster with height than across, so the flanks stack in lobes, not flutes)
    float bul = texture(uCloud, p * vec3(1.0, 2.2, 1.0) / 800.0 + vec3(0.3, uTime * 0.001, 0.0)).r - 0.5;
    top += bul * 260.0 * gCell;
    // and its whole outline breaks into rounded heads, each a cell of the cellular noise pushed out: heads
    // on heads, every one bulging on its own and shading the seam to its neighbour
    vec4 m = texture(uCloud, p / 250.0 + vec3(0.17, uTime * 0.0012, 0.41));
    float wm = m.g * 0.55 + m.b * 0.3 + m.a * 0.15;
    top += (wm - 0.5) * 200.0 * gCell;
  }
  float h = (p.y - uCl.x) / (top - uCl.x);
  if (h <= 0.0 || h >= 1.0) return 0.0;
  if (gTowers && (gCell < 0.01 || p.y < gSea - 12.0)) return 0.0;
  // a thick, continuous sea near the court with a rolling surface; patchier toward the horizon
  float near = 1.0 - smoothstep(300.0, 1400.0, length(p.xz));
  cov = clamp(mix(cov * 0.8 + 0.3, 0.78, near * 0.6), 0.0, 1.0);
  cov = max(cov, gCell);
  // dense below, thinning through the upper half so the noise carves rounded cumulus heads into the top
  // (a tower holds its body nearly to the top, a cauliflower head on a solid column)
  float prof = smoothstep(0.0, 0.12, h) * smoothstep(1.0, mix(0.45, 0.88, gCell), h);
  // (a tower's heads are bigger than the sea's)
  vec3 q = p / mix(300.0, 520.0, gCell) + vec3(uTime * 0.0016, 0.0, uTime * 0.0006);
  vec4 n = texture(uCloud, q);
  float wf = n.g * 0.625 + n.b * 0.25 + n.a * 0.125;
  float base = remap(n.r, wf - 1.0, 1.0, 0.0, 1.0);
  // the height profile erodes the noise itself, so the tops come out as distinct rounded heads
  base *= prof;
  base = mix(base, sqrt(max(base, 0.0)), gCell);
  float d = remap(base, 1.0 - cov, 1.0, 0.0, 1.0);
  d = clamp(d, 0.0, 1.0) * cov;
  // a firm edge: cumulus are sharp against clear air
  d = smoothstep(0.0, 0.25, d) * d * 2.0;
  if (d <= 0.0) return 0.0;
  if (detail || (gCell > 0.05 && gDet)) {
    vec3 dn = texture(uCloudD, p / mix(95.0, 62.0, gCell) + vec3(uTime * 0.01, -uTime * 0.004, 0.0)).rgb;
    float det = dn.r * 0.625 + dn.g * 0.25 + dn.b * 0.125;
    det = mix(det, 1.0 - det, clamp(h * 3.0, 0.0, 1.0));
    // (a tower's rind is billowed harder and cut sharp: heads on heads, crisp against the air)
    d = remap(d, det * mix(0.32, 0.5, gCell), 1.0, 0.0, 1.0);
    if (gCell > 0.05) d = mix(d, smoothstep(0.0, 0.08, d), gCell * 0.6);
  }
  return max(d, 0.0) * uCl.w;
}

vec2 slab(vec3 ro, vec3 rd, float y0, float y1) {
  if (abs(rd.y) < 1e-4) return (ro.y > y0 && ro.y < y1) ? vec2(0.0, 1e5) : vec2(1e9, -1e9);
  float a = (y0 - ro.y) / rd.y, b = (y1 - ro.y) / rd.y;
  return vec2(max(min(a, b), 0.0), max(a, b));
}

float sunShadowRaw(vec3 wp) {
  vec3 c = (uShM1 * vec4(wp, 1.0)).xyz;
  if (any(lessThan(c, vec3(0.0))) || any(greaterThan(c, vec3(1.0)))) return 1.0;
  return texture(uSh1, vec3(c.xy, c.z - 0.0008));
}

void main() {
  float d = texture(tDepth, vUv).r;
  vec4 ndc = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec4 wpH = uInvVP * ndc;
  vec3 wp = wpH.xyz / wpH.w;
  vec3 ro = cameraPosition;
  vec3 rd = normalize(wp - ro);
  bool sky = d > 0.99999;
  float tScene = sky ? 1e6 : length(wp - ro);
  float jit = fract(ign(gl_FragCoord.xy) + uFrame * 0.6180339);
  float cs = dot(rd, uSunDir);
  float phHaze = hgPhase(cs, 0.76) * 0.85 + hgPhase(cs, -0.2) * 0.15;
  vec3 sun = uSunCol * (1.0 - uStorm * 0.4);
  vec3 hazeC = hazeColor(rd);
  vec3 ambHaze = skyLUT(vec3(0.0, 1.0, 0.0)) * 0.55 + skyLUT(normalize(vec3(rd.x, 0.15, rd.z))) * 0.45;
  // the skylight a body of air receives comes from the whole dome, which is blue: the warmth in the haze
  // is the sun's own light scattered forward, so distant islands fade toward blue grey away from the sun
  ambHaze = luma(ambHaze) * vec3(0.72, 0.85, 1.12) * 0.9;
  // under the storm the air takes the slate of the cloud deck
  ambHaze = mix(ambHaze, vec3(0.05, 0.056, 0.075) * (1.0 + uFlashL * 6.0), uStorm * 0.85);
  vec3 S = vec3(0.0);
  float T = 1.0;

  // the cloud slab along this ray
  vec2 cl = slab(ro, rd, uCl.x, uCl.y + uCl.z + 720.0);
  float tc0 = cl.x, tc1 = min(cl.y, tScene);
  tc1 = min(tc1, 3200.0);

  // 1. shadowed haze from the eye to the clouds, the scene or 340 m
  // looking up, the ray leaves the thick low air quickly
  float skyLen = mix(900.0, 160.0, smoothstep(0.0, 0.5, rd.y));
  // (the camera usually sits inside the tall slab that holds towers and wisps: the shadowed haze runs to
  // the dense sea below instead, or 200 m, so the giant's shafts are never skipped)
  // (a ray that never meets the sea, rising from above it, must not end the haze at zero)
  vec2 seaHit = slab(ro, rd, uCl.x, uCl.y + 26.0);
  float tSea = seaHit.y > seaHit.x ? seaHit.x : 1e9;
  // (toward stone the shadowed walk reaches 600 m, so a giant seen from far out still stands in his own
  // shafts; the clouds and wisps start where they always did)
  float tHS = min(min(tScene, tSea), sky ? min(200.0, skyLen) : 600.0);
  float tH = min(tHS, 200.0);
  tc0 = max(tc0, tH);
  if (tHS > 0.5) {
    // (the steps crowd toward the eye, where shafts are narrow on screen and the knight stands)
    float dt0 = tHS / float(HAZE_STEPS);
    for (int i = 0; i < HAZE_STEPS; i++) {
      float u0 = float(i) / float(HAZE_STEPS), u1 = (float(i) + 1.0) / float(HAZE_STEPS);
      float ta = u0 * u0 * tHS, tb = u1 * u1 * tHS;
      float dt = tb - ta;
      float t = ta + dt * jit;
      vec3 p = ro + rd * t;
      float h = exp(-(p.y - uFog.w) / uFog.z);
      float sig = uFog.x * (1.0 + uStorm * 1.5) + uFog.y * h;
      float vis = sunShadowRaw(p);
      vec3 Sc = (sun * vis * phHaze * uShaft * 1.2 + ambHaze * 0.5) * sig;
      float tr = exp(-sig * dt);
      S += T * Sc * (1.0 - tr) / max(sig, 1e-6);
      T *= tr;
    }
  }
  // beyond the shadowed walk the air on to the stone (or down to the sea, which marches its own) is
  // integrated whole: far islands and the giant's far side fall back into it
  float tE = sky ? tHS : min(tScene, tSea);
  if (tE > tHS) {
    float tr = exp(-fogDepth(ro + rd * tHS, rd, tE - tHS));
    S += T * (sun * phHaze * uShaft * 1.2 + ambHaze * 0.5) * (1.0 - tr);
    T *= tr;
  }

  // 2. wisps: two thin torn sheets drifting at the islands' height, never over the court; lit through
  // from behind like any thin cloud, grey blue on the side away from the sun
  for (int k = 0; k < 2; k++) {
    float yw = k == 0 ? -30.0 : -9.0;
    float tw = (yw - ro.y) / rd.y;
    if (tw > tH && tw < tScene && rd.y < 0.0 && T > 0.02) {
      vec3 pw = ro + rd * tw;
      float r = length(pw.xz);
      float fade = smoothstep(80.0, 170.0, r) * (1.0 - smoothstep(700.0, 1300.0, r));
      vec2 uv = (pw.xz + uWind * uTime * (k == 0 ? 2.0 : 2.8)) / vec2(520.0, 260.0) + float(k) * 0.37;
      vec2 wq = vec2(texture(uNoise, uv * 0.31).g, texture(uNoise, uv * 0.31 + 0.5).b) - 0.5;
      float n = texture(uNoise, uv + wq * 0.6).r * 0.65 + texture(uNoise, uv * 2.7 + wq).g * 0.35;
      // (seen nearly edge on a torn sheet still has depth: it thickens toward grazing)
      float a = smoothstep(0.55, 0.8, n) * fade * 0.5 * clamp(0.18 / max(-rd.y, 0.02), 1.0, 2.2);
      a = min(a, 0.85);
      if (a > 0.001) {
        float ph = hgPhase(cs, 0.6) * 2.2 + 0.12;
        vec3 Sc = sun * ph * 0.9 + skyLUT(vec3(0.0, 1.0, 0.0)) * 0.7;
        S += T * Sc * a;
        T *= 1.0 - a;
      }
    }
  }

  // 3a. the towers: cumulus standing out of the sea in a ring 0.9 to 1.9 km out, marched on their own so
  // the walk is fine where it meets one (crisp heads), and each sample looks toward the low sun through
  // the tower itself: a bright rind on the heads that face it, deep shade in the folds and on the far side,
  // a dark foot, and a silver edge where the light comes through thin cloud toward the eye
  vec3 tS = vec3(0.0);
  float tT = 1.0, tHit = 1e9;
  float a2 = dot(rd.xz, rd.xz);
  if (TOWER_STEPS > 0 && a2 > 1e-4) {
    float b2 = dot(ro.xz, rd.xz), c2 = dot(ro.xz, ro.xz);
    float dI = b2 * b2 - a2 * (c2 - 850.0 * 850.0);
    float dO = b2 * b2 - a2 * (c2 - 1950.0 * 1950.0);
    float tA = dI > 0.0 ? max((-b2 + sqrt(dI)) / a2, 0.0) : 0.0;
    float tB = dO > 0.0 ? (-b2 + sqrt(dO)) / a2 : -1.0;
    vec2 ys = slab(ro, rd, uCl.y - 14.0, uCl.y + uCl.z + 860.0);
    tA = max(tA, ys.x);
    tB = min(min(tB, ys.y), tScene);
    if (tB > tA) {
      gTowers = true;
      float stride = clamp((tB - tA) / float(TOWER_STEPS) * 1.6, 14.0, 70.0);
      float t = tA + stride * jit;
      bool inT = false;
      int miss = 0;
      float tIn2 = 0.0;
      float pdT = hgPhase(cs, 0.82), pbT = hgPhase(cs, -0.2);
      vec3 ambT = skyLUT(vec3(0.0, 1.0, 0.0)) * 1.2;
      vec3 ambB = ambT * vec3(0.2, 0.24, 0.36);
      // (under the storm deck the towers stand in its shadow: slate, lit only by what leaks round it)
      vec3 sunT = sun * (1.0 - uStorm * 0.85);
      ambT = mix(ambT, vec3(0.05, 0.056, 0.075) * (1.0 + uFlashL * 6.0), uStorm * 0.8);
      ambB = mix(ambB, vec3(0.02, 0.022, 0.03), uStorm * 0.8);
      for (int i = 0; i < TOWER_STEPS; i++) {
        if (t > tB || tT < 0.02) break;
        vec3 p = ro + rd * t;
        if (!inT) {
          gDet = false;
          float dc = cloudDen(p, false);
          gDet = true;
          // (clear of every tower's footprint the walk takes long strides)
          if (dc <= 0.0) { t += gCell < 0.01 ? stride * 2.0 : stride; continue; }
          inT = true;
          // (the fine walk may not give up before it has passed where the stride found the tower, or it
          // would hand back to the stride, which steps back again: no progress past the outer rind)
          tIn2 = t + 30.0;
          t = max(tA, t - stride * (0.9 - jit * 0.4));
          continue;
        }
        float den = cloudDen(p, true);
        float dt = 4.0 + t * 0.0025;
        if (den > 0.002) {
          tHit = min(tHit, t);
          // toward the sun through the tower, in doubling steps
          gDet = false;
          float od = 0.0, ls = 6.0;
          vec3 lp = p;
          for (int j = 0; j < 5; j++) {
            lp += uSunDir * ls;
            od += cloudDen(lp, false) * ls;
            ls *= 1.9;
          }
          gDet = true;
          float cov; float top = seaTopAt(p.xz, cov);
          float hf = clamp((p.y - gSea) / max(top - gSea, 1.0), 0.0, 1.0);
          float sigE = den * 0.5;
          // three orders of scattering, each softer and less directional than the last
          // (a cumulus is bright all through: light that has scattered many times still fills the
          // shaded side, grey against the sunlit rind, never as dark as the sky behind it)
          float Ls = 0.0, a = 1.0, b = 1.0;
          for (int k = 0; k < 3; k++) {
            float ph = mix(pbT, pdT, 0.75 * pow(0.5, float(k)) + 0.25) + 0.06 * float(k);
            Ls += b * exp(-od * 0.2 * a) * ph;
            a *= 0.35; b *= 0.4;
          }
          // (thin cloud at a head's edge lets the light through toward the eye: the silver lining)
          float edge = 1.0 - smoothstep(0.0, 0.5, den);
          Ls += edge * exp(-od * 0.05) * pdT * 1.6;
          // (with the sun behind the eye the very outside of each head is dim, the light not yet turned
          // toward us: the seams between heads draw as darker lines)
          float powder = mix(1.0 - exp(-od * 0.6), 1.0, smoothstep(-0.2, 0.6, cs));
          // (the foot stands in the sea's shadow and sees little sky)
          float foot = smoothstep(0.0, 0.3, hf);
          vec3 Sc = sunT * Ls * mix(1.0, powder, 0.7) * 9.0 * mix(0.35, 1.0, foot)
                  + mix(ambB, ambT, hf * hf) * 0.75;
          float tr = exp(-sigE * dt);
          tS += tT * Sc * (1.0 - tr);
          tT *= tr;
          miss = 0;
        } else if (++miss > 3 && t > tIn2) {
          inT = false;
          miss = 0;
        }
        t += dt;
      }
      gTowers = false;
      gCell = 0.0;
      // the air between the eye and the tower: it falls back toward the haze
      if (tHit < 1e8) {
        float th = exp(-0.35 * fogDepth(ro + rd * tH, rd, max(tHit - tH, 0.0)));
        tS = tS * th + hazeC * (1.0 - th) * (1.0 - tT);
      }
    }
  }
  vec3 Sa = S;
  float Ta = -1.0;

  // 3. the sea of cloud (the towers above it were marched apart; they slot in where the sea walk passes
  // their front face)
  float tc1s = min(tc1, slab(ro, rd, uCl.x, uCl.y + uCl.z + 70.0).y);
  if (tc1s > tc0 && T > 0.01 && CLOUD_STEPS > 0) {
    float tc1 = tc1s;
    float len = tc1 - tc0;
    // long strides through clear air; on touching cloud, step back and walk it finely
    float dtB = clamp(len / float(CLOUD_STEPS) * 1.5, 6.0, 120.0);
    float t = tc0 + dtB * jit;
    bool inside = false;
    int empty = 0;
    float tIn = 0.0;
    float pd = hgPhase(cs, 0.78), pb = hgPhase(cs, -0.25);
    vec3 ambTop = skyLUT(vec3(0.0, 1.0, 0.0)) * 1.15;
    // (the bellies and the valleys between the heads see the blue dome, not the sun: cool, not beige)
    vec3 ambBot = ambTop * vec3(0.26, 0.3, 0.42) + sun * 0.008;
    for (int i = 0; i < CLOUD_STEPS + CLOUD_STEPS / 2; i++) {
      if (t > tc1 || T < 0.015) break;
      if (Ta < 0.0 && t >= tHit) { Sa = S; Ta = T; }
      vec3 p = ro + rd * t;
      float far = t - tc0;
      float dt = inside ? clamp(t * 0.014, 2.5, 30.0) : dtB;
      float den = cloudDen(p, inside && far < 900.0);
      if (!inside) {
        // (the fine walk may not leave again before it is back where the stride found the cloud)
        if (den > 0.0) { inside = true; tIn = t; t = max(tc0, t - dtB * (0.85 - jit * 0.3)); continue; }
        // (over a tower's footprint the strides shorten: its flanks are too narrow for the long ones)
        t += gCell > 0.001 ? min(dtB, 18.0) : dtB;
        continue;
      }
      if (den > 0.002) {
        // light toward the sun
        float od = 0.0;
        float ls = 7.0;
        vec3 lp = p;
        for (int j = 0; j < LIGHT_STEPS; j++) {
          lp += uSunDir * ls;
          od += cloudDen(lp, false) * ls;
          ls *= 2.0;
        }
        // (dense enough that a head has a crisp sunlit rind and a dark belly)
        float cov; float top = seaTopAt(p.xz, cov);
        float sigE = den * 0.1 * (1.0 + gCell * 2.0);
        float hf = clamp((p.y - uCl.x) / (top - uCl.x), 0.0, 1.0);
        vec3 Ls = vec3(0.0);
        float a = 1.0, b = 1.0;
        for (int k = 0; k < 3; k++) {
          // each bounce forgets more of the sun's direction: the higher orders are nearly isotropic
          float ph = mix(pb, pd, 0.75 * pow(0.6, float(k)) + 0.25) + 0.045 * float(k);
          Ls += b * exp(-od * 0.075 * a) * ph;
          a *= 0.45; b *= 0.22;
        }
        float powder = 1.0 - exp(-den * 0.075 * 18.0);
        // (the sun paints the heads that face it; everything it cannot see takes the sky's blue)
        vec3 Sc = sun * Ls * mix(1.0, powder * 2.0, 0.5) * 7.0 + mix(ambBot, ambTop, hf * hf) * 1.7;
        float tr = exp(-sigE * dt);
        S += T * Sc * (1.0 - tr);
        T *= tr;
        empty = 0;
      } else if (++empty > 2 && t > tIn) {
        // out the far side of a wisp or a head: back to long strides
        inside = false;
        empty = 0;
      }
      t += dt * (1.0 + far / 1800.0);
    }
    // a grazing ray can spend its steps in the heads of the sea: if it ran out still seeing through, walk
    // on to the towers in even strides, lit by two looks toward the sun
    if (t < tc1 && T > 0.04 && tc1 > 800.0) {
      float t2 = max(t, 800.0);
      float st = max((tc1 - t2) / 20.0, 12.0);
      t2 += st * jit;
      for (int i = 0; i < 20; i++) {
        if (T < 0.03 || t2 > tc1) break;
        if (Ta < 0.0 && t2 >= tHit) { Sa = S; Ta = T; }
        vec3 p = ro + rd * t2;
        float den = cloudDen(p, false);
        if (den > 0.002) {
          float od = cloudDen(p + uSunDir * 30.0, false) * 30.0 + cloudDen(p + uSunDir * 120.0, false) * 90.0;
          float cov; float top = seaTopAt(p.xz, cov);
          float hf = clamp((p.y - uCl.x) / (top - uCl.x), 0.0, 1.0);
          float Ls = exp(-od * 0.075) * pd + exp(-od * 0.03) * 0.3 * mix(pb, pd, 0.5) + 0.02;
          vec3 Sc = sun * Ls * 7.0 + mix(ambBot, ambTop, hf * hf) * 1.7;
          float tr = exp(-den * 0.1 * (1.0 + gCell * 2.0) * st);
          S += T * Sc * (1.0 - tr);
          T *= tr;
        }
        t2 += st;
      }
    }
  }

  if (tHit < 1e8) {
    if (Ta < 0.0) { Sa = S; Ta = T; }
    S = Sa + Ta * tS + tT * (S - Sa);
    T *= tT;
  }

  // 4. analytic haze for whatever is left of the ray
  float t0 = max(max(tH, tc0 < tc1 ? tc1 : tH), tE);
  float t1 = sky ? skyLen : tScene;
  if (t1 > t0) {
    vec3 p0 = ro + rd * t0;
    float tr = exp(-fogDepth(p0, rd, t1 - t0));
    S += T * hazeC * (1.0 - tr);
    T *= tr;
  }
  vec4 res = vec4(S, T);
  // far pixels (the sea of cloud, the haze over it) keep a running average of last frames' marches,
  // reprojected through last frame's camera; near ones (the giant moves) take this frame alone
  if (uHistOn > 0.5) {
    vec3 hp = sky ? ro + rd * 3000.0 : wp;
    vec4 pc = uPrevVP * vec4(hp, 1.0);
    vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
    if (pc.w > 0.0 && all(greaterThan(puv, vec2(0.002))) && all(lessThan(puv, vec2(0.998)))) {
      // (the open sky and the far towers drift slowly: they average longer, so their edges settle)
      float hw = (sky ? 0.93 : 0.88) * smoothstep(150.0, 400.0, tScene);
      res = mix(res, texture(tHist, puv), hw);
    }
  }
  gl_FragColor = res;
}`;

// Ground truth for contact darkening: a horizon based ambient occlusion from the depth buffer.
export const AO_FRAG = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uInvP;
uniform vec2 uRes;
uniform float uRadius;
uniform vec2 uProj;
varying vec2 vUv;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 viewPos(vec2 uv) {
  float d = texture(tDepth, uv).r;
  vec4 v = uInvP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
void main() {
  float d0 = texture(tDepth, vUv).r;
  if (d0 > 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv);
  vec2 px = 1.0 / uRes;
  vec3 Px = viewPos(vUv + vec2(px.x, 0.0)), Pmx = viewPos(vUv - vec2(px.x, 0.0));
  vec3 Py = viewPos(vUv + vec2(0.0, px.y)), Pmy = viewPos(vUv - vec2(0.0, px.y));
  vec3 dx = abs(Px.z - P.z) < abs(P.z - Pmx.z) ? Px - P : P - Pmx;
  vec3 dy = abs(Py.z - P.z) < abs(P.z - Pmy.z) ? Py - P : P - Pmy;
  vec3 N = normalize(cross(dx, dy));
  float rad = uRadius * (1.0 + -P.z * 0.012);
  vec2 sr = rad * uProj / -P.z;
  float phi = ign(gl_FragCoord.xy) * 6.2832;
  float occ = 0.0;
  const int D = 6, S = 5;
  for (int i = 0; i < D; i++) {
    float a = phi + float(i) * 6.2832 / float(D);
    vec2 dir = vec2(cos(a), sin(a));
    for (int j = 0; j < S; j++) {
      float s = (float(j) + 0.5 + fract(phi * 3.7 + float(j) * 0.618)) / float(S);
      vec2 uv = vUv + dir * sr * s * s;
      vec3 Q = viewPos(uv);
      vec3 v = Q - P;
      float l = length(v);
      float c = max(dot(N, v / max(l, 1e-4)) - 0.08, 0.0);
      occ += c * (1.0 - smoothstep(rad * 0.5, rad, l));
    }
  }
  float ao = 1.0 - occ / float(D * S) * 1.6;
  gl_FragColor = vec4(clamp(ao, 0.0, 1.0));
}`;
