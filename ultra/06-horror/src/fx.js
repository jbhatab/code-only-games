// The storm outside, glass, dust in the beam, and the lightning.
import * as THREE from 'three';
import { G } from './state.js';
import { U } from './materials.js';
import { windows } from './world.js';
import { P } from './player.js';

export const fx = { sky: null, dust: null, glass: null };

const SKY_VERT = `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; }`;
const SKY_FRAG = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform float uTime, uLightning;
uniform vec3 uBolt, uCam;
uniform sampler2D uNoise;
float n2(vec2 p){ return texture2D(uNoise, p).r; }
// the eye stands this far above the sea
const float SEA = 6.0;
// sea stacks and a reef off the point, in the world (x, z, radius, height above the sea)
const vec4 RK0 = vec4(36.0, 190.0, 13.0, 17.0);
const vec4 RK1 = vec4(-48.0, 270.0, 18.0, 14.0);
const vec4 RK2 = vec4(104.0, 235.0, 11.0, 21.0);
const vec4 RK3 = vec4(8.0, 128.0, 10.0, 3.5);
vec4 rk(int i) { return i == 0 ? RK0 : i == 1 ? RK1 : i == 2 ? RK2 : RK3; }
// the big seas only, as heights (metres above the mean): enough to stand up against the mist behind them
float seaH(vec2 P) {
  // the four big seas (95, 57, 34 and 20.5 m long), their directions and deep water speeds worked out ahead
  float h = 4.7500 * (exp(sin(0.06614 * dot(vec2(0.6316, -0.7753), P) + 0.80549 * uTime + 0.0) - 1.0) - 0.37);
  h += 2.8500 * (exp(sin(0.11023 * dot(vec2(0.6491, -0.7607), P) + 1.03989 * uTime + 1.7) - 1.0) - 0.37);
  h += 1.7100 * (exp(sin(0.18372 * dot(vec2(-0.1250, -0.9922), P) + 1.34249 * uTime + 3.4) - 1.0) - 0.37);
  h += 1.0260 * (exp(sin(0.30620 * dot(vec2(0.8193, -0.5733), P) + 1.73315 * uTime + 5.1) - 1.0) - 0.37);
  float grp = 0.55 + 0.9 * n2(P * 0.004 + vec2(0.0, uTime * 0.004));
  return h * grp * 0.6;
}

// a rock: sheer sided, cracked into ledges, a broken top of pinnacles and notches
float rockOne(vec2 W, int i) {
  vec4 R = rk(i);
  vec2 q = W - R.xy;
  float r = length(q) / R.z;
  if (r > 1.25) return -99.0;
  float a = atan(q.y, q.x);
  float lobe = 0.72 + 0.5 * n2(vec2(a * 0.16 + float(i) * 0.23, 0.41));
  float rn = r / lobe;
  if (rn >= 1.0) return -99.0;
  float prof = R.w * pow(1.0 - rn * rn, 0.3);
  prof *= 0.42 + 0.7 * n2(W * 0.05 + float(i) * 0.31) + 0.25 * n2(W * 0.16 + 0.5);
  float tq = prof / 2.6;
  prof = mix(prof, (floor(tq) + smoothstep(0.2, 0.8, fract(tq))) * 2.6, 0.6);
  return prof - 1.2;
}
// the storm sky: the clouds, the moon a smear behind them, the lighthouse on the point, the lightning
vec3 skyCol(vec3 d) {
  float hor = max(d.y, 0.0);
  vec2 p = d.xz / (hor + 0.18) * 0.35;
  float c = n2(p*0.25 + vec2(uTime*0.004, 0.0))*0.6 + n2(p*0.7 - vec2(uTime*0.007, uTime*0.002))*0.4;
  float c2 = n2(p*1.6 + vec2(uTime*0.01, 0.0));
  float dens = smoothstep(0.3, 0.75, c*0.8 + c2*0.3);
  vec3 col = mix(vec3(0.045, 0.052, 0.07), vec3(0.010, 0.012, 0.018), dens);
  col += vec3(0.02, 0.024, 0.035) * smoothstep(0.25, 0.0, hor);
  // the moon low over the sea to the south, only ever a brighter smear through the thinner cloud
  vec3 Md = normalize(vec3(-0.35, 0.3, 0.89));
  float md = max(dot(d, Md), 0.0);
  col += vec3(0.05, 0.058, 0.075) * (pow(md, 60.0) * 1.4 + pow(md, 8.0) * 0.35) * (1.0 - dens * 0.75);
  vec3 Lp = vec3(0.105, 0.024, 0.994);
  float ph = uTime * 0.7;
  vec3 bm = vec3(cos(ph), 0.0, sin(ph));
  float bd = dot(bm, d), den = max(1.0 - bd * bd, 1e-4);
  float sB = (bd * dot(d, Lp) - dot(bm, Lp)) / den;
  float tB = (dot(d, Lp) - bd * dot(bm, Lp)) / den;
  vec3 nB = cross(d, bm);
  float dB = abs(dot(Lp, nB)) / max(length(nB), 1e-4);
  float wB = 0.004 + 0.07 * max(sB, 0.0);
  float beam = (sB > 0.0 && tB > 0.0) ? exp(-(dB * dB) / (wB * wB)) * exp(-sB * 1.4) : 0.0;
  float toUs = pow(max(dot(bm, -normalize(Lp)), 0.0), 40.0);
  float lamp = exp(-dot(d - normalize(Lp), d - normalize(Lp)) / 0.00002) * (0.4 + 8.0 * toUs);
  col += vec3(0.95, 0.88, 0.7) * (beam * 0.16 * (1.0 - dens * 0.6) + lamp * 0.8 + toUs * 0.02 * smoothstep(0.3, 0.0, hor));
  float bolt = max(0.0, dot(d, normalize(uBolt)));
  col += vec3(0.6, 0.68, 0.95) * uLightning * (0.35 + 0.65*(1.0 - dens)) * (0.3 + pow(bolt, 6.0)*2.5);
  return col;
}
// the mist over the water: rain squalls hang in it as darker and paler curtains along the horizon
vec3 mistCol(vec3 d) {
  float az = atan(d.x, d.z);
  float sq = n2(vec2(az * 0.9 + uTime * 0.006, 0.3)) * 0.6 + n2(vec2(az * 2.7 - uTime * 0.01, 0.7)) * 0.4;
  return vec3(0.05, 0.058, 0.074) * (0.75 + 0.5 * sq) + vec3(0.3, 0.35, 0.45) * uLightning * 0.35;
}
void main(){
  vec3 d = normalize(vDir);
  float hor = d.y;
  vec3 col;
  // near the horizon the sea is marched as a height field, so the big seas stand up dark against the mist behind
  // them, and the rocks off the point rise out of it; elsewhere the ray meets the mean surface
  float tHit = -1.0, rid = -1.0, skim = 1e3;
  if (hor < 0.07 && hor > -0.09) {
    float tp = 30.0;
    // no crest reaches the eye, so a ray at or above the level can only meet a rock
    for (int i = 0; i < 22; i++) {
      if (hor >= 0.0) break;
      float tc = 30.0 * pow(1.17, float(i + 1));
      float hs = seaH(d.xz * tc);
      float dc = hor * tc + SEA - hs;
      if (dc < 0.0) {
        float a0 = tp, a1 = tc;
        for (int j = 0; j < 5; j++) {
          float am = 0.5 * (a0 + a1);
          if (hor * am + SEA - seaH(d.xz * am) < 0.0) a1 = am; else a0 = am;
        }
        tHit = a1;
        break;
      }
      // how close the ray skims over a high crest: spindrift torn off it hangs there
      skim = min(skim, dc + max(2.0 - hs, 0.0) * 2.0 + tc * 0.004);
      tp = tc;
    }
    // the rocks, each searched only where the ray passes over it
    float hl = max(length(d.xz), 1e-4);
    vec2 u = d.xz / hl;
    for (int i = 0; i < 4; i++) {
      vec4 R = rk(i);
      vec2 rel = R.xy - uCam.xz;
      float sAl = dot(rel, u);
      float rad = R.z * 1.25;
      float lat2 = dot(rel, rel) - sAl * sAl;
      if (sAl <= 0.0 || lat2 > rad * rad) continue;
      float hw = sqrt(rad * rad - lat2);
      float t0 = max(sAl - hw, 1.0) / hl, t1 = (sAl + hw) / hl;
      if (tHit > 0.0 && t0 > tHit) continue;
      if (hor * t0 + SEA > R.w * 1.35 && hor * t1 + SEA > R.w * 1.35) continue;
      float tq = t0;
      for (int j = 0; j < 14; j++) {
        float tc = mix(t0, t1, float(j + 1) / 14.0);
        if (hor * tc + SEA < rockOne(d.xz * tc + uCam.xz, i)) {
          float a0 = tq, a1 = tc;
          for (int k = 0; k < 4; k++) {
            float am = 0.5 * (a0 + a1);
            if (hor * am + SEA < rockOne(d.xz * am + uCam.xz, i)) a1 = am; else a0 = am;
          }
          if (tHit < 0.0 || a1 < tHit) { tHit = a1; rid = float(i); }
          break;
        }
        tq = tc;
      }
    }
  }
  if (hor > 0.0 && tHit < 0.0) {
    col = skyCol(d);
    // the horizon is lost in mist: the sky fades into it the lower it gets
    col = mix(col, mistCol(d), exp(-hor * 22.0) * 0.92);
  } else if (rid >= 0.0) {
    // a rock: black basalt running with water, a little light from the moon on its seaward faces, the sea breaking
    // white round its foot
    vec2 W = d.xz * tHit + uCam.xz;
    int ri = int(rid + 0.5);
    float h0 = rockOne(W, ri);
    float hx = rockOne(W + vec2(0.6, 0.0), ri);
    float hz = rockOne(W + vec2(0.0, 0.6), ri);
    vec3 n = normalize(vec3(-(hx - h0) / 0.6, 1.0, -(hz - h0) / 0.6));
    vec3 Md = normalize(vec3(-0.35, 0.3, 0.89));
    float y = hor * tHit + SEA;
    // jointed basalt: vertical cracks and columns down the faces, the ledges paler with salt and the birds
    vec2 qd = W - rk(ri).xy;
    float col0 = n2(vec2(atan(qd.y, qd.x) * 1.9 + float(ri), y * 0.012));
    vec3 rc = vec3(0.012, 0.013, 0.015) * (0.45 + 0.9 * col0) * (0.7 + 0.5 * n2(W * 0.2));
    rc += vec3(0.02, 0.02, 0.019) * smoothstep(0.75, 0.95, n.y) * n2(W * 0.3);
    col = rc * (0.25 + 0.75 * max(dot(n, Md), 0.0)) + vec3(0.04, 0.045, 0.06) * pow(1.0 - max(dot(n, -d), 0.0), 4.0) * 0.6;
    col += vec3(0.08, 0.09, 0.12) * uLightning * (0.3 + 0.7 * max(n.y, 0.0));
    float wash = smoothstep(2.6, 0.2, y) * (0.5 + 0.5 * n2(W * 0.15 + vec2(uTime * 0.3, 0.0)));
    col = mix(col, vec3(0.14, 0.15, 0.16) + vec3(0.3, 0.34, 0.4) * uLightning * 0.5, wash * 0.8);
    col = mix(col, mistCol(d), 1.0 - exp(-tHit * 0.004));
  } else {
    // the sea, six metres below: each pixel's ray meets the water and the waves there are summed as they run in
    // from the south west, long swell under wind sea under chop, each wave sharp crested and wide troughed, and
    // each dropped once a pixel is too coarse to hold it so the far water does not shimmer
    float t = tHit > 0.0 ? tHit : SEA / max(-hor, 0.0008);
    vec2 P = d.xz * t;
    float fp = max(length(fwidth(P)), 0.003);
    vec2 grad = vec2(0.0); float h = 0.0, hm = 0.0, cr = 0.0;
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float L = 95.0 * pow(0.6, fi);
      float k = 6.2832 / L;
      float ang = 0.45 + 0.6 * sin(fi * 2.3 + 0.4);
      vec2 D = vec2(sin(ang), -cos(ang));
      float A = L * 0.05;
      float f = smoothstep(2.0 * fp, 7.0 * fp, L);
      float ph = k * dot(D, P) + sqrt(9.81 * k) * uTime + fi * 1.7;
      float e = exp(sin(ph) - 1.0);
      h += A * f * e; hm += A * f;
      grad += A * f * e * cos(ph) * k * D;
      if (i >= 1 && i <= 4) cr = max(cr, f * pow(e, 10.0));
    }
    // wave groups: sets of bigger seas come through with calmer water between
    float grp = 0.55 + 0.9 * n2(P * 0.004 + vec2(0.0, uTime * 0.004));
    h *= grp; grad *= grp;
    // capillary ripples from the rain and the wind, only where the pixel is fine enough
    float fr = smoothstep(1.5, 0.15, fp);
    vec2 q = P * 0.35 + vec2(uTime * 0.05, -uTime * 0.11);
    grad += (vec2(n2(q + vec2(0.004, 0.0)), n2(q + vec2(0.0, 0.004))) - n2(q)) * 30.0 * fr;
    vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
    float cv = max(dot(n, -d), 0.0);
    float F = 0.02 + 0.98 * pow(1.0 - cv, 5.0);
    vec3 r = reflect(d, n); r.y = max(r.y, 0.01);
    vec3 refl = mix(skyCol(normalize(r)), mistCol(r), exp(-r.y * 22.0) * 0.92);
    float hh = hm > 0.0 ? h / hm : 0.0;
    // the water itself: near black, a little green where a lit wave face is thin enough to see into
    vec3 body = vec3(0.003, 0.006, 0.007) + vec3(0.01, 0.03, 0.028) * uLightning * smoothstep(0.3, 0.8, hh);
    col = mix(body, refl, F);
    // a wave face turned toward you is steep and dark; seen against the mist behind it, it reads as a shape
    col *= 1.0 - 0.55 * smoothstep(0.15, 0.6, dot(grad, -normalize(d.xz))) * step(0.0, tHit);
    // white water: crests breaking in the wind, streaks of old foam drawn out along it, and close in the surf
    // rolling toward the sea wall in long lines
    float wc = n2(P * 0.012 + vec2(uTime * 0.003, -uTime * 0.008)) * 0.6 + n2(P * 0.05 - uTime * 0.01) * 0.4;
    float foam = smoothstep(0.3, 0.75, cr * grp) * smoothstep(0.32, 0.55, wc) * smoothstep(0.2, 0.5, n2(P * 0.09 + 0.3));
    float streak = smoothstep(0.58, 0.78, n2(vec2(P.x * 0.05 + P.y * 0.02, P.y * 0.006 - uTime * 0.004))) * smoothstep(0.3, 0.6, wc) * 0.5;
    float sx = P.y * 0.075 + uTime * 0.09 + (n2(P * 0.008) - 0.5) * 1.5;
    float fx = fract(sx);
    float surf = smoothstep(0.0, 0.015, fx) * exp(-fx * 7.0) * smoothstep(0.35, 0.6, n2(vec2(P.x * 0.03, sx * 0.2)))
               * smoothstep(110.0, 30.0, P.y) * smoothstep(6.0, 16.0, P.y);
    // the sea boils white round the rocks, and the foam trails off them downwind
    float ring = 0.0;
    vec2 W = P + uCam.xz;
    for (int i = 0; i < 4; i++) {
      vec4 R = rk(i);
      vec2 qq = W - R.xy;
      float rr = length(qq) / R.z;
      float trail = smoothstep(0.0, 1.0, dot(normalize(qq), vec2(0.45, 0.89))) * 1.2;
      ring = max(ring, smoothstep(1.9 + trail, 0.95, rr) * smoothstep(0.3, 0.65, n2(W * 0.05 + vec2(uTime * 0.02, float(i)))));
    }
    float fm = clamp(foam + streak + surf * 1.2 + ring, 0.0, 1.0);
    vec3 foamC = vec3(0.15, 0.16, 0.17) * (0.55 + 0.6 * n2(P * 0.3)) + vec3(0.3, 0.34, 0.4) * uLightning * 0.5;
    col = mix(col, foamC, fm * 0.85);
    // the mist closes in with distance and swallows the horizon
    col = mix(col, mistCol(d), 1.0 - exp(-t * 0.004));
  }
  // spindrift: spray torn off the high crests hangs just over them, pale against the dark water behind
  col = mix(col, mistCol(d) * 1.9 + vec3(0.2, 0.23, 0.28) * uLightning * 0.4, exp(-max(skim, 0.0) * 0.9) * 0.45);
  // and every few seconds a sea bursts on a rock and throws a column of spray up into the wind, which tears it
  // away to leeward as it falls
  for (int i = 0; i < 4; i++) {
    vec4 R = rk(i);
    float per = 6.5 + float(i) * 2.7;
    float ph = fract(uTime / per + float(i) * 0.37);
    float fade = smoothstep(0.0, 0.02, ph) * smoothstep(0.75, 0.2, ph);
    if (fade <= 0.0) continue;
    vec2 rel = R.xy - uCam.xz;
    float hl = max(length(d.xz), 1e-4);
    vec2 u = d.xz / hl;
    float sAl = dot(rel, u);
    if (sAl <= 0.0) continue;
    float tA = sAl / hl;
    if (tHit > 0.0 && tA > tHit + R.z * 1.2 && rid != float(i)) continue;
    float y = hor * tA + SEA;
    float Hp = (R.w + 6.0) * 1.5 * sqrt(clamp(ph / 0.22, 0.0, 1.0)) * (1.0 - 0.25 * smoothstep(0.3, 0.75, ph));
    float drift = y * 0.35 * ph;
    float lat = dot(rel - u * sAl, vec2(-u.y, u.x)) + drift;
    float wid = R.z * (0.7 + 1.6 * ph) + y * 0.25;
    float dens = exp(-pow(lat / wid, 2.0)) * smoothstep(Hp, Hp * 0.35, y) * smoothstep(-1.0, 2.0, y);
    dens *= 0.4 + 1.1 * n2(vec2(lat * 0.04 + float(i), y * 0.03 - uTime * 0.12));
    dens = smoothstep(0.12, 0.7, dens) * fade * 0.9;
    vec3 spr = mistCol(d) * 2.4 + vec3(0.03, 0.033, 0.04) + vec3(0.35, 0.4, 0.48) * uLightning * 0.6;
    spr = mix(spr, mistCol(d), 1.0 - exp(-tA * 0.003));
    col = mix(col, spr, clamp(dens, 0.0, 0.9));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const DUST_VERT = /* glsl */`
uniform float uTime, uSize;
uniform vec3 uCam, uLightPos, uLightDir, uLightCol;
uniform float uCosOuter, uFlash, uLightning, uMoon;
uniform vec4 uWA[4], uWB[4], uWC[4];
uniform int uWN;
attribute float seed;
varying float vB;
varying float vShaft;
void main(){
  vec3 p = position;
  p += vec3(sin(uTime*0.13 + seed*31.0), sin(uTime*0.07 + seed*17.0)*0.6 - uTime*0.01, cos(uTime*0.11 + seed*13.0))*0.4;
  vec3 box = vec3(7.0, 3.2, 7.0);
  vec3 rel = mod(p - uCam + box*0.5, box) - box*0.5;
  vec3 w = uCam + rel;
  vec3 d = w - uLightPos; float dl = length(d);
  float cone = smoothstep(uCosOuter, uCosOuter + 0.06, dot(d/dl, uLightDir));
  vB = cone * uFlash / (1.0 + dl*dl*0.25) * 1.6 + uLightning*0.08;
  // motes drifting through the moonlight from the windows: the same window test the walls use for their light patches
  float shaft = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= uWN) break;
    vec4 A = uWA[i], B = uWB[i], C = uWC[i];
    bool xPlane = A.x < 1.0;
    float lc = xPlane ? C.x : C.z;
    float t = ((A.y - (xPlane ? w.x : w.z)) / lc);
    if (t <= 0.0) continue;
    vec3 hit = w + C.xyz * t;
    float along = xPlane ? hit.z : hit.x;
    shaft += step(A.z, along) * step(along, A.w) * step(B.x, hit.y) * step(hit.y, B.y) * C.w;
  }
  vShaft = clamp(shaft, 0.0, 1.0);
  vB += vShaft * (uMoon * 9.0 + uLightning * 0.6);
  vB *= smoothstep(0.0, 0.6, w.y) * (0.6 + 0.4*fract(seed*91.7));
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  float z = max(0.2, -mv.z);
  vB *= smoothstep(0.3, 0.9, z);
  gl_PointSize = max(1.2, uSize * (0.5 + fract(seed*13.1)) / z);
}`;
const DUST_FRAG = /* glsl */`
precision highp float;
varying float vB;
varying float vShaft;
uniform vec3 uLightCol;
void main(){
  vec2 c = gl_PointCoord - 0.5; float r = length(c);
  float a = smoothstep(0.5, 0.0, r);
  vec3 col = mix(uLightCol, vec3(0.62, 0.72, 0.95), vShaft);
  gl_FragColor = vec4(col * vB * a * 0.8, 1.0);
}`;

// Window glass: dirty, beaded with rain that runs, catches the lightning
const GLASS_VERT = `attribute float frost; varying float vFrost; varying vec2 vUv; varying vec3 vW; void main(){ vFrost = frost; vUv = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;
const GLASS_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; varying vec3 vW; varying float vFrost;
uniform float uTime, uLightning, uMoon, uFrost;
uniform sampler2D uNoise;
uniform vec3 uLightPos, uLightCol; uniform float uFlash;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
// one layer of beads stuck to the glass: x body, y dark rim, z the bright lens of sky caught in it
vec3 beads(vec2 p, float scale, float density, float seed) {
  vec2 g = p * scale; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
  float r = h(id + seed);
  vec2 o = (vec2(h(id + seed * 3.1), h(id + seed * 5.7)) - 0.5) * 0.5;
  float size = 0.08 + 0.26 * pow(h(id + seed * 7.7), 2.0);
  vec2 q = (f - o) / size;
  q.y *= 1.15; q.y += max(0.0, -q.y) * 0.25;
  q.x *= 1.0 + 0.3 * (h(id + seed * 2.3) - 0.5);
  float d = length(q);
  float on = step(1.0 - density, r);
  float m = smoothstep(1.0, 0.8, d) * on;
  float rim = smoothstep(0.55, 0.95, d) * m;
  float lens = smoothstep(0.5, 0.0, length(q - vec2(0.0, -0.35))) * on;
  float hl = smoothstep(0.22, 0.0, length(q - vec2(-0.3, 0.4))) * on;
  return vec3(m, rim, lens * 0.6 + hl * 1.6);
}
void main(){
  vec2 p = vec2(vW.x + vW.z, vW.y);
  vec3 b1 = beads(p, 38.0, 0.55, 1.0);
  vec3 b2 = beads(p + 0.37, 71.0, 0.45, 9.0);
  vec3 b3 = beads(p + 0.71, 17.0, 0.18, 21.0);
  // running drops: a few, wandering, leaving a broken beaded trail behind them
  vec2 g2 = p * vec2(5.0, 1.0); vec2 id2 = floor(g2);
  float lane = h(vec2(id2.x, 3.0));
  float sp = 0.25 + lane * 0.5;
  float y = fract(g2.y * 0.3 + uTime * sp * 0.12 + h(vec2(id2.x, 9.0)));
  float x = fract(g2.x) - 0.5 + sin(g2.y * 2.3 + id2.x * 4.0) * 0.05 + sin(g2.y * 9.0 + id2.x) * 0.012;
  float alive = step(0.55, lane);
  float run = smoothstep(0.035, 0.012, abs(x)) * smoothstep(0.0, 0.015, y) * smoothstep(0.05, 0.02, y) * alive;
  float trail = smoothstep(0.012, 0.0, abs(x)) * smoothstep(0.03, 0.4, y) * smoothstep(1.0, 0.5, y) * step(0.4, fract(g2.y * 9.0 + lane * 7.0)) * alive * 0.6;
  float body = max(max(b1.x, b2.x * 0.8), max(b3.x, max(run, trail)));
  float rim = max(max(b1.y, b2.y * 0.8), b3.y);
  float lens = max(max(b1.z, b2.z * 0.7), b3.z) + run * 1.2;
  // grime: grey film, salt crusted along the bottom of each pane, a few streaks washed down
  float dirt = texture2D(uNoise, p * 0.3).g;
  float streak = texture2D(uNoise, vec2(p.x * 2.6, p.y * 0.12)).b;
  float salt = smoothstep(0.22, 0.0, vUv.y) * (0.5 + 0.5 * texture2D(uNoise, p * 1.7).r);
  vec3 storm = vec3(0.6, 0.7, 0.95);
  float sky = uMoon * 0.1 + uLightning * 1.4;
  vec3 col = storm * sky * (0.05 + dirt * 0.12 + salt * 0.25 + body * 0.35 + lens * 2.6);
  // the torch catches every bead
  float dl = length(vW - uLightPos);
  col += uLightCol * uFlash * (0.006 + salt * 0.02 + dirt * 0.01 + body * 0.03 + lens * 0.12) / (1.0 + dl * dl * 0.3);
  float a = clamp(0.06 + dirt * 0.14 + smoothstep(0.55, 0.8, streak) * 0.12 + salt * 0.4 + body * 0.18 + rim * 0.3 + vFrost * 0.7, 0.0, 0.92);
  col += vec3(0.02, 0.022, 0.025) * vFrost;
  gl_FragColor = vec4(col, a);
}`;

export function buildFx(scene, camera, phone) {
  // sky
  const skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    uniforms: { uTime: U.uTime, uLightning: U.uLightning, uBolt: { value: new THREE.Vector3(0.3, 0.5, 1) }, uCam: { value: new THREE.Vector3() }, uNoise: { value: U.uGrime.value } } });
  // drawn after the solid world, so only what shows through a window is ever shaded
  const sky = new THREE.Mesh(new THREE.SphereGeometry(74, 24, 12), skyMat);
  sky.renderOrder = 5; sky.frustumCulled = false;
  scene.add(sky); fx.sky = sky;

  // glass panes for every window, merged
  const gl = [];
  for (const w of windows) {
    const g = new THREE.PlaneGeometry(w.width, w.top - w.sill);
    const outer = w.plane - w.inward * 0.18;
    if (w.axis === 2) { if (w.inward < 0) g.rotateY(Math.PI); g.translate(w.mid, (w.sill + w.top) / 2, outer); }
    else { g.rotateY(w.inward > 0 ? Math.PI / 2 : -Math.PI / 2); g.translate(outer, (w.sill + w.top) / 2, w.mid); }
    const n = g.attributes.position.count;
    const fr = new Float32Array(n).fill(w.frosted ? 1 : 0);
    g.setAttribute('frost', new THREE.BufferAttribute(fr, 1));
    gl.push(g);
  }
  const glassMat = new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, transparent: true, depthWrite: false,
    uniforms: { uTime: U.uTime, uLightning: U.uLightning, uMoon: U.uMoon, uFrost: { value: 0 }, uNoise: { value: U.uGrime.value },
      uLightPos: { value: new THREE.Vector3() }, uLightCol: { value: new THREE.Color() }, uFlash: { value: 0 } } });
  fx.glassMat = glassMat;
  for (const g of gl) { const m = new THREE.Mesh(g, glassMat); m.renderOrder = 5; scene.add(m); }

  // dust
  const N = phone ? 380 : 1600;
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = Math.random() * 7; pos[i * 3 + 1] = Math.random() * 3.2; pos[i * 3 + 2] = Math.random() * 7; seed[i] = Math.random(); }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dustMat = new THREE.ShaderMaterial({ vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uSize: { value: 4 }, uCam: { value: new THREE.Vector3() }, uLightPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3() }, uLightCol: { value: new THREE.Color() }, uCosOuter: { value: 0.86 }, uFlash: { value: 0 }, uLightning: U.uLightning,
      uMoon: U.uMoon, uWN: { value: 0 }, uWA: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uWB: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
      uWC: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) } } });
  const dust = new THREE.Points(dg, dustMat);
  dust.frustumCulled = false; dust.renderOrder = 6;
  scene.add(dust); fx.dust = dust;
}

const _d = new THREE.Vector3();
export function updateFx(camera, room) {
  fx.sky.position.copy(camera.position);
  fx.sky.material.uniforms.uCam.value.copy(camera.position);
}

export function fxBeforeRender(renderer, scene, camera, wins) {
  const flash = fx.flash || (fx.flash = scene.children.find(o => o.isSpotLight));
  const du = fx.dust.material.uniforms;
  wins = wins || [];
  du.uWN.value = Math.min(4, wins.length);
  for (let k = 0; k < du.uWN.value; k++) { du.uWA.value[k].copy(wins[k].A); du.uWB.value[k].copy(wins[k].B); du.uWC.value[k].copy(wins[k].C); }
  du.uCam.value.copy(camera.position);
  du.uLightPos.value.copy(flash.position);
  du.uLightDir.value.copy(flash.target.position).sub(flash.position).normalize();
  du.uLightCol.value.copy(flash.color);
  du.uCosOuter.value = Math.cos(flash.angle);
  du.uFlash.value = flash.intensity / 30;
  const gu = fx.glassMat.uniforms;
  gu.uLightPos.value.copy(flash.position); gu.uLightCol.value.copy(flash.color); gu.uFlash.value = flash.intensity / 30;
}
