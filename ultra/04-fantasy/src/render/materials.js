// Materials. Every surface is described physically (albedo in linear light, metalness, roughness, normal,
// occlusion) from generated textures sampled at two scales, then shaded by look.js.
import * as THREE from 'three';
import { U, COMMON } from './look.js';

// Shared surface builders in GLSL.
export const SURF = /* glsl */ `
// bump mapping from a procedural height, no tangents needed (Mikkelsen's surface gradient)
vec3 bumpN(vec3 N, vec3 pos, float h, float k) {
  vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
  float dhdx = dFdx(h), dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, N), r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
  return normalize(abs(det) * N - k * grad);
}
// weathered stone with moss: p, n in the object's own frame (metres), toW turns that frame to the world.
// tint: base albedo (linear); ao: baked occlusion; moss: how much moss wants to grow here; crack: carved joints
// the cells of a cushion carpet: distance to the nearest clump's heart, the vector to it, the gap to the next
float cushion(vec2 x, out vec2 toC, out float gap, out float id) {
  vec2 i = floor(x), f = fract(x);
  float d1 = 8.0, d2 = 8.0;
  toC = vec2(0.0); id = 0.0;
  for (int k = 0; k < 9; k++) {
    vec2 g = vec2(float(k - (k / 3) * 3) - 1.0, float(k / 3) - 1.0);
    vec2 r = g + 0.15 + hash22(i + g) * 0.7 - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; toC = r; id = hash12(i + g + 0.37); }
    else if (d < d2) d2 = d;
  }
  d1 = sqrt(d1);
  gap = sqrt(d2) - d1;
  return d1;
}

Surf stoneSurf(vec3 p, vec3 n, mat3 toW, vec3 tint, float ao, float moss, float crack, float dist) {
  vec4 A1, A2; vec3 N1, N2; vec2 C1, C2;
  triSampleCA(uStoneA, uStoneN, p, n, 0.17, A1, N1, C1);
  float far = smoothstep(18.0, 60.0, dist);
  A2 = A1; N2 = N1; C2 = C1;
  if (far < 0.99) triSampleCA(uStoneA, uStoneN, p * 1.0 + 11.3, n, 0.83, A2, N2, C2);
  float h = mix(A1.g * 0.55 + A2.g * 0.45, A1.g, far);
  float cv = mix(A1.r * 0.5 + A2.r * 0.5, A1.r, far);
  float rough = mix(A1.b * 0.5 + A2.b * 0.5, A1.b, far);
  float lichen = max(A1.a, A2.a * (1.0 - far));
  float cav = mix(min(C1.x, C2.x), C1.x, far);
  float tao = mix(C1.y * C2.y, C1.y, far);
  vec3 Nn = mixN(n, N1, N2, 1.0 - far);
  Surf s;
  vec3 alb = tint * (0.5 + cv * 1.0);
  // dirt and damp gather in the creases
  alb *= mix(0.55, 1.0, smoothstep(0.2, 0.55, cav));
  // water runs down the faces from every ledge and leaves dark streaks, some green black with algae
  float vert = 1.0 - smoothstep(0.35, 0.8, abs(n.y));
  float streak = texture(uNoise, vec2((p.x + p.z) * 0.42, p.y * 0.03)).r * 0.6 + texture(uNoise, vec2(p.x * 0.11 + p.z * 0.09, p.y * 0.012)).r * 0.4;
  float wet = smoothstep(0.47, 0.66, streak) * vert;
  // the streaks are darkest just under a ledge, where the water leaves the stone
  alb *= mix(vec3(1.0), vec3(0.34, 0.37, 0.32), wet);
  rough = clamp(rough - wet * 0.3, 0.2, 1.0);
  // lichen in colonies of three kinds: orange where birds perch (tops and arrises), grey green crusts and
  // white crusts on the open faces; none in the damp creases
  vec2 lq = vec2(p.x + p.z * 0.7, p.y + p.z * 0.4);
  float lsel = texture(uNoise, lq * 0.045 + 0.31).b;
  float lsel2 = texture(uNoise, lq * 0.09 + 0.77).r;
  vec3 lc = mix(vec3(0.27, 0.29, 0.24), vec3(0.5, 0.5, 0.46), smoothstep(0.42, 0.62, lsel));
  lc = mix(lc, vec3(0.44, 0.17, 0.03), smoothstep(0.5, 0.68, lsel2 + max(n.y, 0.0) * 0.25));
  float lAmt = lichen * smoothstep(0.25, 0.6, cav) * (0.45 + 0.5 * smoothstep(0.3, 0.7, texture(uNoise, lq * 0.02).g)) * (1.0 - wet * 0.7);
  alb = mix(alb, lc, lAmt);
  rough = mix(rough, 0.95, lAmt);
  alb *= 1.0 - crack * 0.55;
  // moss: thick on what faces the sky, creeping out of the crevices
  vec4 M1, M2; vec3 MN1, MN2;
  float mOn = 0.0;
  if (moss > 0.02) {
    triSample(uMossA, uMossN, p, n, 0.45, M1, MN1);
    M2 = M1; MN2 = MN1;
    if (far < 0.99) triSample(uMossA, uMossN, p + 5.1, n, 1.7, M2, MN2);
    float mh = mix(M1.g * 0.6 + M2.g * 0.4, M1.g, far);
    // the painted mask is per vertex: its edge must never show the triangles. Break it per pixel at three
    // scales, let fibrous strands creep out along the stone, and scatter specks in a fringe beyond the edge
    vec3 pq = p * vec3(1.0, 0.8, 1.0);
    float brk = (texture(uNoise, pq.xz * 0.55 + pq.y * 0.31).r - 0.5) * 0.55
              + (texture(uNoise, pq.zy * 1.3 + pq.x * 0.53).g - 0.5) * 0.4
              + (texture(uNoise, pq.xy * 7.9 + pq.z * 1.7).b - 0.5) * 0.2
              + (texture(uNoise, pq.zx * 21.0 + pq.y * 3.3).r - 0.5) * 0.12 * (1.0 - far);
    float fib = texture(uNoise, vec2(dot(pq, vec3(17.0, 2.0, 5.0)), dot(pq, vec3(1.5, 3.0, -1.2)))).r;
    // (the noise is as strong as the mask itself, so the outline is the noise's, the place is the mask's)
    float mv = 0.5 + (moss - 0.5) * 0.95 + (mh - h) * 0.35 + (1.0 - cav) * 0.1 - crack * 0.1 + brk * 1.35 * (1.0 - far * 0.5);
    mOn = smoothstep(0.47, 0.55, mv + (fib - 0.5) * 0.22);
    float fringe = smoothstep(0.2, 0.47, mv) * (1.0 - mOn) * (1.0 - far);
    float speck = smoothstep(0.58, 0.78, texture(uNoise, pq.xz * 13.0 + pq.y * 2.3).r * 0.55 + fib * 0.45);
    mOn = max(mOn, fringe * speck * 0.85);
    float hue = M1.r * 0.6 + M2.r * 0.4;
    // every cushion its own kind: deep green, yellow green, a rusty gold, a grey green; the tips that
    // catch the light paler, the damp roots near black, dry and brown at the ragged edges
    vec2 cq = vec2(p.x + p.y * 0.5, p.z - p.y * 0.3);
    float kind = texture(uNoise, cq * 0.32).r * 0.7 + texture(uNoise, cq * 0.09 + 0.4).g * 0.3;
    vec3 mc = mix(vec3(0.016, 0.03, 0.008), vec3(0.062, 0.08, 0.02), smoothstep(0.35, 0.68, kind));
    mc = mix(mc, vec3(0.1, 0.07, 0.024), smoothstep(0.64, 0.8, kind));
    mc = mix(mc, vec3(0.05, 0.058, 0.042), smoothstep(0.26, 0.08, kind) * 0.85);
    // dead and dried patches where the cushion has outgrown its water, brown in the middle of the green
    float dead = smoothstep(0.62, 0.78, texture(uNoise, cq * 0.21 + 0.17).b);
    mc = mix(mc, vec3(0.075, 0.058, 0.032), dead * 0.6);
    mc *= 0.75 + hue * 0.5;
    mc = mix(mc, mc * vec3(1.5, 1.55, 1.2) + vec3(0.02, 0.025, 0.0), M2.a * (1.0 - far) * 0.8);
    float edgeDry = 1.0 - smoothstep(0.0, 0.35, mOn * (moss * 1.15 + (mh - h) * 0.55) - 0.35);
    mc = mix(mc, vec3(0.085, 0.066, 0.035), edgeDry * 0.5);
    mc *= 0.4 + mh * 0.9;
    Nn = normalize(mix(Nn, mixN(n, MN1, MN2, 1.0 - far), mOn));
    // the carpet is a crowd of separate cushions a third of a metre across, each domed to its own height
    // and broken into smaller clumps, with dark gaps between them where the light never gets in; on a few
    // of them, small flowers (within 30 m; beyond, the texture alone carries it)
    float cAO = 1.0;
    float cNear = 1.0 - smoothstep(16.0, 30.0, dist);
    if (cNear > 0.01 && mOn > 0.05) {
      vec3 an = abs(n);
      bool flatN = an.y >= max(an.x, an.z);
      vec3 t1 = flatN || an.x <= an.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
      vec3 t2 = flatN ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      vec2 uvc = vec2(dot(p, t1), dot(p, t2));
      // (warped, so the cushions are lumpy and their seams wander instead of tiling)
      vec4 wn = texture(uNoise, uvc * 0.6 + 0.13);
      uvc += (wn.rg - 0.5) * 0.4;
      vec2 toC, toC2; float gap, id, gap2, id2;
      float d = cushion(uvc / 0.24, toC, gap, id);
      float d2 = cushion(uvc / 0.085 + 5.7, toC2, gap2, id2);
      float hc = 0.3 + 0.7 * id;
      // (the dome tilts the surface away from its heart, steepest at the rim; the taller, the steeper)
      vec2 g = -toC * (0.75 * hc) * smoothstep(0.2, 0.8, d) - toC2 * 0.45 * smoothstep(0.2, 0.8, d2);
      Nn = normalize(Nn + (t1 * g.x + t2 * g.y) * cNear);
      // (not every seam is a gap: neighbours of a height grow into each other; where one stands over
      // the next, or the noise says so, the seam opens into a dark pit)
      float open = smoothstep(0.35, 0.65, wn.b + abs(id - 0.5) * 0.5);
      float crev = (1.0 - smoothstep(0.0, 0.16, gap)) * open;
      float crev2 = (1.0 - smoothstep(0.0, 0.1, gap2)) * 0.7;
      cAO = mix(1.0, 0.18 + 0.4 * hc, crev) * mix(1.0, 0.72, crev2) * (0.62 + 0.38 * hc);
      cAO = mix(1.0, cAO, cNear);
      // the tall cushions' crowns paler and yellower where their tips dry in the sun
      mc = mix(mc, mc * vec3(1.3, 1.32, 1.0), smoothstep(0.65, 1.0, hc) * (1.0 - smoothstep(0.0, 0.55, d)) * cNear);
      mc *= mix(1.0, 0.4, crev * cNear);
      // flowers: one cushion in ten carries a few tiny white, yellow or pale violet stars
      float fl = step(0.9, id) * step(0.7, id2) * (1.0 - smoothstep(0.1, 0.17, d2)) * cNear;
      vec3 fc = id2 > 0.9 ? vec3(0.42, 0.36, 0.6) : (id2 > 0.8 ? vec3(0.75, 0.6, 0.12) : vec3(0.78, 0.78, 0.72));
      mc = mix(mc, fc, fl);
      cAO = mix(cAO, 1.0, fl);
    }
    alb = mix(alb, mc, mOn);
    rough = mix(rough, 0.92, mOn);
    tao = mix(tao, (0.6 + mh * 0.4) * cAO, mOn);
  }
  s.albedo = alb;
  s.metal = 0.0;
  s.rough = rough;
  s.ao = ao * mix(1.0, tao, 0.8);
  s.N = normalize(toW * Nn);
  s.emit = vec3(0.0);
  s.sss = mOn * 0.25;
  s.spec = mix(1.0, 0.45, mOn);
  s.sheen = mOn * 0.35;
  return s;
}
`;

const WORLD_VERT = /* glsl */ `
attribute vec3 acol;
attribute vec4 aprm;
varying vec3 vCol; varying vec4 vPrm; varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON; varying mat3 vToW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz; vO = position; vON = normal; vToW = mat3(modelMatrix);
  vN = normalize(mat3(modelMatrix) * normal);
  vCol = acol; vPrm = aprm;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

// Static painted geometry: per vertex albedo in "acol" and (ao, moss, flag, emissive) in "aprm".
export function worldMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uSkyOccOn: { value: opts.skyOcc === false ? 0 : 1 }, uCutOn: { value: opts.cut ? 1 : 0 } },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${SURF}
      uniform float uSkyOccOn; uniform float uCutOn;
      varying vec3 vCol; varying vec4 vPrm; varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON; varying mat3 vToW;
      void main() {
        if (uCutOn > 0.5) cutAway(vW, 0.7);
        vec3 Ng = normalize(vN + vec3(1e-4, 2e-4, 1e-4));
        vec3 n = normalize(vON + vec3(1e-4, 2e-4, 1e-4));
        float dist = length(cameraPosition - vW);
        // painted colours were bright and pastel: bring them to real stone albedos
        vec3 tint = pow(vCol, vec3(1.25)) * 0.62;
        mat3 toW = vToW;
        // on the court the moss keeps to the joints: the open flags only carry a little
        float isCourt = step(0.5, vPrm.z) * step(vPrm.z, 1.5);
        Surf s = stoneSurf(vO, n, toW, tint, vPrm.x, vPrm.y * (1.0 - isCourt * 0.6), 0.0, dist);
        if (vPrm.z > 1.5) {
          // bark: deep furrows running along the trunk
          vec4 B; vec3 BN;
          triSample(uBarkA, uBarkN, vO * vec3(1.0, 0.5, 1.0), n, 0.8, B, BN);
          s.albedo = vec3(0.075, 0.06, 0.05) * (0.55 + B.r * 0.8) * mix(0.5, 1.0, B.g);
          s.albedo = mix(s.albedo, vec3(0.2, 0.22, 0.15), B.a * 0.6);
          s.rough = 0.85; s.N = normalize(toW * BN); s.ao *= 0.6 + 0.4 * B.g; s.sss = 0.0; s.sheen = 0.0; s.spec = 0.6;
        } else if (vPrm.z > 0.5) {
          // the court: rings of worn flagstones, moss in the joints, a gold sun inlaid at its heart
          float r = length(vO.xz);
          float a = atan(vO.z, vO.x);
          float ring = r / 2.5;
          float ri = floor(ring);
          float ca = (a + 3.14159) * max(ri, 1.0) * 2.5 / 2.3 + ri * 0.37;
          float fr = fract(ring), fa = fract(ca);
          float gw = 0.035;
          float grout = smoothstep(0.0, gw, fr) * smoothstep(1.0, 1.0 - gw, fr) * smoothstep(0.0, gw * 0.7, fa) * smoothstep(1.0, 1.0 - gw * 0.7, fa);
          float tv = hash12(vec2(ri, floor(ca)));
          float tilt = (hash12(vec2(floor(ca), ri + 7.0)) - 0.5) * 0.06 * fr + (tv - 0.5) * 0.03;
          float inlay = smoothstep(0.16, 0.08, abs(r - 3.2)) + smoothstep(0.1, 0.05, abs(r - 6.0)) * 0.7;
          float rays = smoothstep(0.93, 0.98, abs(sin(a * 6.0))) * step(r, 6.0) * step(3.2, r);
          float gold = clamp(inlay + rays, 0.0, 1.0);
          float hh = grout * 0.05 + tilt - gold * 0.004;
          vec3 Nb = bumpN(s.N, vW, hh, 1.0);
          s.N = normalize(mix(s.N, Nb, 0.9));
          s.albedo *= mix(0.35, 1.0, grout) * (0.82 + tv * 0.3);
          s.ao *= mix(0.5, 1.0, grout);
          vec4 M; vec3 MN;
          triSample(uMossA, uMossN, vO, n, 0.6, M, MN);
          float jm = (1.0 - grout) * smoothstep(0.25, 0.6, M.g + vPrm.y * 0.4);
          s.albedo = mix(s.albedo, mix(vec3(0.03, 0.05, 0.012), vec3(0.13, 0.16, 0.03), M.r), jm);
          s.rough = mix(s.rough, 0.95, jm);
          float wornGold = gold * smoothstep(0.2, 0.6, texture(uNoise, vO.xz * 0.15).g + 0.25);
          s.albedo = mix(s.albedo, vec3(0.95, 0.62, 0.24), wornGold * 0.95);
          s.metal = wornGold * 0.95;
          s.rough = mix(s.rough, 0.32, wornGold);
        }
        s.emit = vCol * vPrm.w * 6.0;
        // an island's underside hangs in its own gloom: damp rock that sees little of the bright sea
        // below past the island's own bulk
        if (vPrm.z < 0.5) s.ao *= mix(1.0, 0.38, smoothstep(0.05, -0.75, Ng.y));
        float sh = sunShadow(vW, Ng);
        float so = uSkyOccOn > 0.5 ? bulkOcc(vW, s.N) : 1.0;
        vec3 V = normalize(cameraPosition - vW);
        s.rough = aaRough(s.rough, Ng);
        vec3 c = shade(s, vW, V, sh, so);
        gl_FragColor = vec4(c, cutAlpha(1.0));
      }`,
  });
}

// The cut out cards of blossoms, leaves, grass and hanging moss. Normals were bent round each canopy at
// build time so a tree reads as a soft mass; light shines through from behind.
// aLeaf = (occlusion, sway weight, atlas cell x, atlas cell y)
export function foliageMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uWindK: { value: opts.wind ?? 1 } },
    vertexShader: /* glsl */ `
      attribute vec4 aLeaf;
      uniform float uTime; uniform float uWindK;
      varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vAo; varying vec2 vCell;
      void main() {
        vUv = uv; vCell = aLeaf.zw; vAo = aLeaf.x;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float ph = dot(wp.xyz, vec3(0.37, 0.21, 0.29));
        wp.xyz += vec3(sin(uTime * 1.7 + ph * 3.0), sin(uTime * 2.3 + ph * 2.0) * 0.4, cos(uTime * 1.3 + ph * 2.6)) * 0.06 * aLeaf.y * uWindK;
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vAo; varying vec2 vCell;
      void main() {
        cutAway(vW, 1.0);
        // (a card brushing the lens dissolves: up close its flat cut out shape is all that would show)
        float camD = length(vW - cameraPosition);
        if (camD < 2.6 && ign(gl_FragCoord.xy) > smoothstep(0.9, 2.6, camD)) discard;
        vec4 t = texture(uAtlas, (vCell + clamp(vUv, 0.01, 0.99)) * 0.5);
#ifdef A2C
        if (t.a < 0.2) discard;
        float la = smoothstep(0.3, 0.7, t.a);
#else
        if (t.a < 0.5) discard;
        float la = 1.0;
#endif
        vec3 V = normalize(cameraPosition - vW);
        Surf s;
        s.albedo = pow(t.rgb, vec3(2.2)) * 0.85;
        // (white petals are not white paper: their albedo tops out near 0.5, and the inner ones, out of the
        // light, darker still, so a canopy reads as a mass of flowers and not a hole burned in the frame)
        float pale = smoothstep(0.35, 0.7, luma(s.albedo));
        s.albedo = mix(s.albedo, s.albedo * 0.58, pale) * mix(1.0, 0.55 + 0.45 * vAo, pale);
        s.metal = 0.0; s.rough = 0.55; s.ao = vAo; s.emit = vec3(0.0);
        s.N = normalize(vN); s.sss = mix(0.85, 0.45, pale); s.spec = 0.5; s.sheen = -1.0;
        float sh = sunShadow(vW, s.N);
        gl_FragColor = vec4(shade(s, vW, V, sh, bulkOcc(vW, s.N)), cutAlpha(la));
      }`,
    side: THREE.DoubleSide,
  });
}

// depth material for cut out foliage in the shadow maps
export function foliageDepthMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uAtlas: U.uAtlas },
    vertexShader: /* glsl */ `
      attribute vec4 aLeaf; varying vec2 vUv; varying vec2 vCell;
      void main() { vUv = uv; vCell = aLeaf.zw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas; varying vec2 vUv; varying vec2 vCell;
      void main() { if (texture(uAtlas, (vCell + clamp(vUv, 0.01, 0.99)) * 0.5).a < 0.5) discard; gl_FragColor = vec4(1.0); }`,
    side: THREE.DoubleSide,
  });
}

// tumbling rubble, instanced
export function debrisMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON;
      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vW = w.xyz; vO = position * 1.7 + instanceMatrix[3].xyz * 0.0 + vec3(gl_InstanceID) * 3.1; vON = normal;
        vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${SURF}
      varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON;
      void main() {
        vec3 Ng = normalize(vN);
        Surf s = stoneSurf(vO, normalize(vON), mat3(1.0), vec3(0.2, 0.18, 0.16), 0.9, 0.2, 0.0, 30.0);
        s.N = Ng;
        vec3 V = normalize(cameraPosition - vW);
        gl_FragColor = vec4(shade(s, vW, V, sunShadow(vW, Ng), 1.0), 1.0);
      }`,
  });
}

// Skinned vertex shader shared by the knight and the Warden: passes the bind pose position and normal
// (for triplanar texturing in the body's own frame) and the skin rotation, so a normal perturbed in the
// bind frame can be turned to the world.
export const SKIN_VERT = (extraDecl = '', extraBody = '') => /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  attribute vec3 acol; attribute vec4 aprm;
  varying vec3 vCol; varying vec4 vPrm; varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON;
  varying vec3 vS0; varying vec3 vS1; varying vec3 vS2;
  ${extraDecl}
  void main() {
    vec3 objectNormal = vec3(normal);
    vec3 transformed = vec3(position);
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <skinning_vertex>
    mat3 R = mat3(modelMatrix) * mat3(skinMatrix);
    vS0 = R[0]; vS1 = R[1]; vS2 = R[2];
    vec4 wp = modelMatrix * vec4(transformed, 1.0);
    vW = wp.xyz; vN = normalize(mat3(modelMatrix) * objectNormal);
    vCol = acol; vPrm = aprm; vO = position; vON = normal;
    ${extraBody}
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

// The knight: plate steel, mail, wool, leather, gilt trim, a bright blade and the lantern's glass.
// aprm = (ao, curvature or wear, material id, emissive). Material ids: 0 plate, 1 mail, 2 cloth,
// 3 leather, 4 gold, 5 blade, 6 dark (visor, gaps), 7 glass, 8 dark plate.
export function knightMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uHit: { value: 0 }, uGlowS: { value: 0 } },
    vertexShader: SKIN_VERT(),
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform float uHit; uniform float uGlowS;
      varying vec3 vCol; varying vec4 vPrm; varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON;
      varying vec3 vS0; varying vec3 vS1; varying vec3 vS2;
      void main() {
        vec3 Ng = normalize(vN);
        vec3 n = normalize(vON);
        mat3 R = mat3(vS0, vS1, vS2);
        float id = floor(vPrm.z + 0.5);
        float wear = vPrm.y;
        Surf s;
        s.emit = vec3(0.0); s.sss = 0.0; s.spec = 1.0; s.sheen = 0.0; s.ao = vPrm.x;
        vec4 A; vec3 Nn;
        if (id < 0.5 || id > 7.5 || id == 5.0 || id == 4.0) {
          triSample(uMetalA, uMetalN, vO, n, 2.2, A, Nn);
          // the forge's hammer marks are there but planished nearly smooth
          Nn = normalize(mix(n, Nn, 0.45));
          // old, much handled steel: dark and blued from the forge, a faint warm patina, mirror enough to
          // carry the sky above and the stone below
          vec3 steel = id > 7.5 ? vec3(0.13, 0.13, 0.14) : vec3(0.27, 0.275, 0.29);
          if (id == 4.0) steel = vec3(0.8, 0.56, 0.26);
          if (id == 5.0) steel = vec3(0.62, 0.63, 0.65);
          // grime settles into the hollows, edges are polished bright by use, scratches cut through it
          float grime = A.a * (1.0 - wear) * (id == 5.0 ? 0.2 : 0.75);
          float scr = A.r;
          s.albedo = mix(steel * (0.9 + scr * 0.6), vec3(0.035, 0.03, 0.028), grime * 0.8);
          s.metal = mix(1.0, 0.25, grime);
          s.rough = clamp(A.b * 0.8 + 0.02 - wear * 0.12 + grime * 0.4 + scr * 0.18 + (id == 5.0 ? -0.1 : 0.0), 0.1, 0.95);
          s.albedo *= 0.8 + wear * 0.45;
          // dents from old blows: shallow dimples that bend the reflections
          vec3 dq = vO * 4.0;
          float d0 = texture(uNoise, dq.xy + dq.z * 0.71).g;
          float dX = texture(uNoise, dq.xy + dq.z * 0.71 + vec2(0.012, 0.0)).g;
          float dY = texture(uNoise, dq.xy + dq.z * 0.71 + vec2(0.0, 0.012)).g;
          float dm = smoothstep(0.66, 0.8, d0) * (id == 5.0 ? 0.0 : 1.0);
          Nn = normalize(Nn - vec3(dX - d0, dY - d0, 0.0) * 3.0 * dm);
          s.N = normalize(R * Nn);
        } else if (id < 1.5) {
          // mail: rings catch tiny sharp highlights
          vec2 g = vec2(vO.x * 1.3 + vO.z * 1.3, vO.y) * 90.0;
          vec2 f = fract(g + vec2(0.5 * step(0.5, fract(floor(g.y) * 0.5)), 0.0)) - 0.5;
          float ring = smoothstep(0.32, 0.24, abs(length(f) - 0.3));
          vec3 bump = normalize(n + (vec3(f.x, f.y, 0.0) * 1.6) * ring);
          s.albedo = vec3(0.38, 0.39, 0.41) * (0.5 + ring * 0.6);
          s.metal = 1.0;
          s.rough = 0.42 - ring * 0.1;
          s.ao *= 0.65 + ring * 0.35;
          s.N = normalize(R * bump);
        } else if (id < 2.5 || id == 3.0) {
          bool leather = id == 3.0;
          triSample(uClothA, uClothN, vO, n, leather ? 1.2 : 3.0, A, Nn);
          vec3 base = pow(vCol, vec3(2.2)) * (leather ? 0.9 : 1.0);
          s.albedo = base * (0.6 + A.r * 0.55) * (1.0 - A.a * 0.25);
          s.metal = 0.0;
          s.rough = leather ? 0.55 + A.a * 0.2 : 0.88;
          s.N = normalize(R * (leather ? normalize(mix(n, Nn, 0.4)) : Nn));
          s.sheen = leather ? 0.2 : 1.0;
          s.sss = leather ? 0.0 : 0.25;
          s.spec = leather ? 1.0 : 0.5;
        } else if (id < 6.5) {
          s.albedo = vec3(0.02); s.metal = 0.0; s.rough = 0.7; s.N = Ng; s.ao *= 0.3;
        } else {
          s.albedo = vec3(1.0, 0.75, 0.4); s.metal = 0.0; s.rough = 0.1; s.N = Ng;
          s.emit = vec3(1.0, 0.62, 0.25) * 9.0 * (uLantern.w > 0.0 ? 1.0 : 0.0);
        }
        s.emit += vCol * vPrm.w * (1.5 + uGlowS * 3.0);
        if (id == 5.0) s.emit += vec3(1.0, 0.9, 0.7) * uGlowS * 4.0;
        s.rough = aaRough(s.rough, Ng);
        vec3 V = normalize(cameraPosition - vW);
        float sh = sunShadow(vW, Ng);
        gGround = 1.0;
        vec3 c = shade(s, vW, V, sh, bulkOcc(vW, s.N));
        c = mix(c, vec3(3.0, 2.7, 2.3), uHit);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

// The cape: heavy wool dyed madder red, gold band at the hem, torn and dirty at the bottom.
export function capeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: /* glsl */ `
      attribute float aIn;
      varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vIn;
      void main() { vUv = uv; vW = position; vN = normal; vIn = aIn; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vIn;
      void main() {
        // (the ragged hem is in the cloth's shape now; this only wobbles the border)
        float tear = texture(uNoise, vec2(vUv.x * 1.6, 0.3)).r * 0.16 + texture(uNoise, vec2(vUv.x * 5.0, 0.7)).g * 0.06;
        vec3 Ng = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float lining = vIn;
        if (!gl_FrontFacing) Ng = -Ng;
        vec2 uv = vUv * vec2(1.6, 2.4);
        vec4 A = texture(uClothA, uv);
        vec3 tn = texture(uClothN, uv).xyz * 2.0 - 1.0;
        vec3 T = normalize(cross(Ng, vec3(0.0, 1.0, 0.0)) + 1e-4);
        vec3 B = cross(Ng, T);
        vec3 N = normalize(T * tn.x * 0.8 + B * tn.y * 0.8 + Ng);
        Surf s;
        // madder red wool, dulled by years of weather
        vec3 red = mix(vec3(0.2, 0.034, 0.026), vec3(0.12, 0.026, 0.022), vUv.y * 0.7);
        // faded where the sun has sat on the shoulders
        red = mix(red, vec3(0.22, 0.09, 0.07), (1.0 - vUv.y) * 0.3);
        s.albedo = red * (0.65 + A.r * 0.55);
        // a thin worn gold border near the hem
        float band = smoothstep(0.014, 0.009, abs(vUv.y - 0.78 + tear * 0.2)) * step(0.45, A.g + 0.2);
        s.albedo = mix(s.albedo, vec3(0.16, 0.1, 0.04), band);
        // dust and mud toward the hem
        float dirt = smoothstep(0.45, 0.95, vUv.y + (A.a - 0.5) * 0.3);
        s.albedo = mix(s.albedo, vec3(0.12, 0.1, 0.08), dirt * 0.6);
        s.metal = 0.0; s.rough = 0.9; s.ao = (0.75 + 0.25 * (1.0 - vUv.y * 0.5)) * (1.0 - lining * 0.45);
        // the inside: an undyed linen lining, dark in the cloak's own shadow
        s.albedo = mix(s.albedo, vec3(0.16, 0.13, 0.1) * (0.7 + A.r * 0.4), lining * 0.7);
        s.N = N; s.emit = vec3(0.0); s.sss = 0.12; s.spec = 0.4; s.sheen = 1.2;
        float sh = sunShadow(vW, Ng);
        gl_FragColor = vec4(shade(s, vW, V, sh, bulkOcc(vW, N)), 1.0);
      }`,
    side: THREE.DoubleSide,
  });
}

// The Warden's skin: weathered stone blocks under moss; cracks burn gold when it gathers strength.
// aprm = (ao, moss, crack, block tone).
// Depth only pass for the giant: the same skinned vertices and the same cut window, no shading. Drawn
// first, it lets the costly stone shader run once per pixel instead of once per overlapping block.
export function wardenDepthMaterial(main) {
  return new THREE.ShaderMaterial({
    uniforms: main.uniforms,
    vertexShader: main.vertexShader,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying vec3 vW;
      void main() {
        cutAway(vW, 1.0);
        gl_FragColor = vec4(0.0, 0.0, 0.0, cutAlpha(1.0));
      }`,
    side: THREE.DoubleSide,
    colorWrite: false,
  });
}

export function wardenMaterial(cut, glow) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uGlow: { value: glow }, uBloom2: { value: 0 }, uCutA: cut.a, uCutB: cut.b, uCutR: cut.r },
    vertexShader: SKIN_VERT('uniform float uGlow[32]; varying float vGlow; attribute float acv; varying float vCv;', `
      vCv = acv;
      vGlow = uGlow[int(skinIndex.x)] * skinWeight.x + uGlow[int(skinIndex.y)] * skinWeight.y
            + uGlow[int(skinIndex.z)] * skinWeight.z + uGlow[int(skinIndex.w)] * skinWeight.w;`).replace('attribute vec3 acol;', 'const vec3 acol = vec3(1.0);'),
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${SURF}
      uniform float uBloom2;
      varying vec4 vPrm; varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec3 vON;
      varying vec3 vS0; varying vec3 vS1; varying vec3 vS2;
      varying float vGlow; varying float vCv;
      void main() {
        cutAway(vW, 1.0);
        vec3 Ng = normalize(vN);
        vec3 n = normalize(vON);
        // a rare folded sliver shows its back: shade it as the front so it never opens a hole
        if (!gl_FrontFacing) { Ng = -Ng; n = -n; }
        mat3 R = mat3(vS0, vS1, vS2);
        float ao = vPrm.x, moss = vPrm.y, crack = vPrm.z, rnd = vPrm.w;
        // each carved block keeps its own tone: cool grey, warm sandstone, a green tinged slate
        vec3 tint = mix(vec3(0.12, 0.118, 0.122), vec3(0.18, 0.155, 0.125), smoothstep(0.2, 0.8, rnd));
        tint = mix(tint, vec3(0.1, 0.112, 0.096), smoothstep(0.75, 0.95, rnd) * 0.8);
        // no two blocks quarried alike: some darker, weathered almost black, a few bleached
        tint *= (0.7 + 0.55 * fract(rnd * 7.31)) * 0.82;
        // weathering stains run down each block from its top
        float stain = texture(uNoise, vec2(vO.x * 0.07 + vO.z * 0.05, vO.y * 0.018)).g;
        tint *= 0.8 + 0.35 * stain;
        float dist = length(cameraPosition - vW);
        // far away the deep joints shrink below a pixel: let them average out instead of drawing black lines
        float farK = smoothstep(40.0, 220.0, dist);
        ao = mix(ao, 0.5 + ao * 0.5, farK);
        // even the deepest joint gets some sky: a crevice, never a hole
        ao = max(ao, 0.22);
        crack *= 1.0 - farK * 0.6;
        Surf s = stoneSurf(vO, n, R, tint, ao, moss, crack, dist);
        // block edges worn pale and dry, hollows dark and damp
        float cv = vCv * 2.0 - 1.0;
        s.albedo *= 1.0 + max(cv, 0.0) * 0.25 * (1.0 - moss);
        s.albedo *= 1.0 - max(-cv, 0.0) * 0.3;
        // moss cushions: the crowns that catch the sun paler and yellower, the damp roots between them dark
        float mk = smoothstep(0.3, 0.7, moss);
        s.albedo *= mix(vec3(1.0), mix(vec3(0.55, 0.6, 0.55), vec3(1.35, 1.32, 1.05), smoothstep(-0.25, 0.35, cv)), mk);
        s.rough = clamp(s.rough - max(-cv, 0.0) * 0.15, 0.25, 1.0);
        // tooling: where the weather has spared a face, the mason's chisel strokes survive: rows of short
        // scoops, each bitten deepest near its start, every row set off from the last, each block dressed
        // its own way
        float near = 1.0 - smoothstep(9.0, 22.0, dist);
        float toolK = near * (1.0 - smoothstep(0.2, 0.5, moss));
        if (toolK > 0.01) {
          vec3 cd = normalize(vec3(fract(rnd * 17.3), fract(rnd * 31.7), fract(rnd * 5.9)) - 0.5 + 1e-3);
          vec3 ad = normalize(cross(cd, n) + 1e-4);
          float u = dot(vO, cd) * 21.0;
          float row = floor(u), fu = fract(u);
          float v = dot(vO, ad) * (7.0 + fract(rnd * 3.7) * 5.0) + fract(sin(row * 12.9898) * 43758.5) * 9.0;
          float cell = floor(v), fv = fract(v);
          float rh = fract(sin(row * 12.9898 + cell * 78.233 + rnd * 9.1) * 43758.5453);
          // (each stroke a short groove narrower than its row, set a little off its line, of its own
          // length, with a gap after it and now and then one missing: dashes, not ripples)
          float off = (fract(rh * 5.31) - 0.5) * 0.3;
          float gr = 1.0 - smoothstep(0.0, 0.3, abs(fu - 0.5 - off));
          float len = 0.45 + 0.4 * fract(rh * 7.7);
          float along = smoothstep(0.0, 0.08, fv) * (1.0 - smoothstep(len * 0.45, len, fv));
          float scoop = gr * gr * along * step(0.2, fract(rh * 3.3)) * (0.5 + rh);
          toolK *= smoothstep(0.3, 0.55, texture(uNoise, vO.xy * 0.11 + vO.z * 0.07).g);
          // (gone before the rows shrink to a few pixels, or they would shimmer into lace)
          toolK *= 1.0 - smoothstep(0.08, 0.2, fwidth(u));
          s.N = bumpN(s.N, vW, -scoop * 0.004 * toolK, 1.0);
          s.albedo *= 1.0 - scoop * 0.12 * toolK;
        }
        // spalls: on the arrises small flakes have broken away, leaving fresh, paler, rougher stone in a
        // shallow scar
        float edge = smoothstep(0.12, 0.45, cv) * (1.0 - smoothstep(0.3, 0.6, moss));
        if (edge > 0.01 && near > 0.0) {
          float sp = texture(uNoise, vO.xy * 0.83 + vO.z * 0.61).r * 0.65 + texture(uNoise, vO.zy * 2.9 + vO.x * 0.4).g * 0.35;
          float spall = smoothstep(0.6, 0.64, sp) * edge;
          s.N = bumpN(s.N, vW, -smoothstep(0.6, 0.72, sp) * edge * 0.012 * near, 1.0);
          s.albedo = mix(s.albedo, s.albedo * vec3(1.45, 1.38, 1.25) + vec3(0.02, 0.018, 0.012), spall * 0.8);
          s.rough = mix(s.rough, 0.95, spall);
        }
        // grit: sand and grains of broken stone lodged in the joints and the hollows, catching the light
        float joint = max(smoothstep(0.35, 0.8, crack), smoothstep(-0.2, -0.6, cv)) * (1.0 - smoothstep(0.4, 0.7, moss));
        if (joint > 0.01 && near > 0.0) {
          float gr = texture(uNoise, vO.xz * 9.0 + vO.y * 4.1).b * 0.6 + texture(uNoise, vO.zy * 23.0 + vO.x * 3.0).r * 0.4;
          float grit = smoothstep(0.5, 0.75, gr) * joint * near;
          s.albedo = mix(s.albedo, vec3(0.23, 0.2, 0.155) * (0.7 + gr * 0.6), grit * 0.75);
          s.rough = mix(s.rough, 1.0, grit);
          s.N = bumpN(s.N, vW, gr * 0.004 * joint * near, 1.0);
        }
        // blossom in the moss when it blooms at the end
        float bl = uBloom2 * smoothstep(0.62, 0.8, moss + texture(uNoise, vO.xz * 0.05).r * 0.3);
        // flowers come up in clusters through the moss, not as a pink coat
        float fl = texture(uNoise, vO.xz * 0.9 + vO.y * 0.3).g * 0.6 + texture(uNoise, vO.zy * 2.7).b * 0.4;
        bl *= smoothstep(0.55, 0.7, fl);
        s.albedo = mix(s.albedo, vec3(0.7, 0.4, 0.46), bl * 0.75);
        s.rough = aaRough(s.rough, Ng);
        vec3 V = normalize(cameraPosition - vW);
        float sh = sunShadow(vW, Ng);
        // a back face is a fold seen through a seam: shade it as a crevice out of the sun
        if (!gl_FrontFacing) { s.ao = min(s.ao, 0.45); sh = 0.0; }
        vec3 c = shade(s, vW, V, sh, 1.0);
        float g = clamp(vGlow, 0.0, 2.0);
        // the veins run only in the deepest joints, narrow and hot
        float vein = smoothstep(0.88, 0.99, crack) * (1.0 - smoothstep(0.4, 0.7, moss)) * (1.0 - farK * 0.5);
        c += vec3(1.0, 0.42, 0.1) * vein * (0.02 + g * 1.3) + vec3(1.0, 0.5, 0.2) * smoothstep(0.6, 0.95, crack) * g * 0.05;
        gl_FragColor = vec4(c, cutAlpha(1.0));
      }`,
    side: THREE.DoubleSide,
  });
}
