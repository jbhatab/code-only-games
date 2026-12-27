// Every material texture is painted on the GPU at load from noise: stone, moss, armour steel, woven cloth,
// bark, an atlas of blossoms, leaves and grass, a tiling noise for effects and the 3D noise the clouds are
// carved from. Each surface set is two textures: A (colour variation, height, roughness, a mask) and
// N (tangent normal xy, cavity, occlusion), the second derived from the height of the first.
import * as THREE from 'three';
import { NOISE, FS_VERT } from './glsl.js';

function target(n, opts = {}) {
  const rt = new THREE.WebGLRenderTarget(n, n, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: opts.mips !== false,
    minFilter: opts.mips !== false ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: opts.aniso ?? 8,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  return rt;
}

// ------------------------------------------------------------------------------------------------
// Surface sets. Each body writes vec4 out = (colour variation, height, roughness, mask).
const SETS = {
  stone: /* glsl */ `
    // a broad lumpy relief, worn by water into soft runnels
    float b = pfbm2(uv * 3.0, vec2(3.0), 6) * 0.5 + 0.5;
    vec2 warp = vec2(pfbm2(uv * 8.0, vec2(8.0), 3), pfbm2(uv * 8.0 + 3.7, vec2(8.0), 3)) * 0.06;
    float runnel = pridge2(vec2(uv.x * 6.0, uv.y * 2.0) + warp * 3.0, vec2(6.0, 2.0), 4);
    // spalls: here and there a skin of stone has flaked away, leaving a sharp edged scar
    vec3 w = pworley2(uv * 4.0 + warp, vec2(4.0), 0.9);
    float spallCell = step(0.72, w.z);
    float spall = spallCell * smoothstep(0.02, 0.09, w.y - w.x);
    // a few long cracks, not a net of them
    vec2 wq = uv * 2.0 + vec2(pfbm2(uv * 5.0, vec2(5.0), 4), pfbm2(uv * 5.0 + 9.1, vec2(5.0), 4)) * 0.11;
    vec3 w2 = pworley2(wq, vec2(2.0), 1.0);
    float crack = 1.0 - smoothstep(0.0, 0.018, w2.y - w2.x);
    crack *= smoothstep(0.15, 0.45, pnoise2(uv * 3.0, vec2(3.0)) + 0.2);
    // granite: feldspar and mica grains, pits where crystals fell out
    vec3 w3 = pworley2(uv * 48.0, vec2(48.0), 1.0);
    float pits = smoothstep(0.16, 0.0, w3.x) * step(0.93, w3.z);
    // (the fine noise is bent by the coarse so its lattice never reads as a weave)
    float speck = (w3.z - 0.5) * smoothstep(0.45, 0.1, w3.x) * 0.5 + (pfbm2(uv * 160.0 + warp * 70.0, vec2(160.0), 2)) * 0.5;
    float grain = pfbm2(uv * 96.0 + warp * 45.0, vec2(96.0), 3);
    float h = 0.5 * b + 0.14 * runnel - 0.16 * spall - 0.3 * crack - 0.1 * pits + grain * 0.06;
    // crusty lichen in ragged patches
    float lf = pfbm2(uv * 7.0 + warp * 3.0, vec2(7.0), 5) + pfbm2(uv * 30.0, vec2(30.0), 3) * 0.25;
    float lichen = smoothstep(0.28, 0.4, lf) * (1.0 - crack);
    float col = 0.5 + pfbm2(uv * 2.0 + 0.3, vec2(2.0), 4) * 0.55 + speck * 0.14 + spall * 0.12 - crack * 0.25 - pits * 0.15 + grain * 0.1 + runnel * 0.06;
    float rough = 0.8 + grain * 0.12 + crack * 0.12 - spall * 0.06 + lichen * 0.1;
    o = vec4(col, h, rough, lichen);`,
  moss: /* glsl */ `
    // cushions of moss, each its own shade, made of tiny fronds
    vec2 warp = vec2(pfbm2(uv * 6.0, vec2(6.0), 3), pfbm2(uv * 6.0 + 5.2, vec2(6.0), 3)) * 0.05;
    vec3 c = pworley2(uv * 11.0 + warp, vec2(11.0), 0.85);
    float clump = 1.0 - smoothstep(0.0, 0.8, c.x);
    clump = sqrt(clump);
    vec3 f = pworley2(uv * 110.0, vec2(110.0), 1.0);
    float frond = 1.0 - smoothstep(0.0, 0.55, f.x);
    vec3 f2 = pworley2(uv * 230.0 + 0.5, vec2(230.0), 1.0);
    float fine = 1.0 - smoothstep(0.0, 0.6, f2.x);
    float n = pfbm2(uv * 18.0, vec2(18.0), 4);
    float h = clump * 0.55 + frond * 0.25 + fine * 0.12 + n * 0.1;
    float hue = clamp(c.z * 0.7 + n * 0.5 + 0.15, 0.0, 1.0);
    float tips = frond * fine * smoothstep(0.35, 0.9, h);
    o = vec4(hue, h, 0.9 - tips * 0.15, tips);`,
  metal: /* glsl */ `
    // hammered plate: shallow dents from the smith, then a life of scratches and grime
    vec3 d = pworley2(uv * 14.0, vec2(14.0), 0.9);
    float dent = smoothstep(0.0, 0.75, d.x);
    float wav = pfbm2(uv * 4.0, vec2(4.0), 4);
    float scr = 0.0;
    for (int i = 0; i < 70; i++) {
      vec2 r = hash22(vec2(float(i) * 3.17, 9.1));
      vec2 r2 = hash22(vec2(float(i) * 7.31, 2.7));
      vec2 c0 = r;
      float ang = r2.x * 6.2832;
      vec2 dir = vec2(cos(ang), sin(ang));
      float len = 0.05 + r2.y * 0.25;
      vec2 q = uv - c0;
      q -= floor(q + 0.5);
      float t = clamp(dot(q, dir), -len, len);
      float dd = length(q - dir * t);
      float wdt = 0.0006 + 0.0012 * fract(r.x * 13.0);
      scr = max(scr, (1.0 - smoothstep(0.0, wdt, dd)) * (0.4 + 0.6 * fract(r.y * 7.0)) * (1.0 - abs(t) / len * 0.6));
    }
    float brushed = pnoise2(vec2(uv.x * 600.0, uv.y * 8.0), vec2(600.0, 8.0)) * 0.5 + 0.5;
    float pit = smoothstep(0.18, 0.0, pworley2(uv * 60.0, vec2(60.0), 1.0).x) * step(0.8, hash12(floor(uv * 60.0)));
    float grime = smoothstep(0.1, 0.7, pfbm2(uv * 3.0 + 4.0, vec2(3.0), 5) + 0.15);
    float h = dent * 0.5 + wav * 0.15 - scr * 0.15 - pit * 0.2;
    float rough = 0.28 + brushed * 0.08 + grime * 0.25 - scr * 0.1 + pit * 0.3;
    o = vec4(scr, h, rough, grime);`,
  cloth: /* glsl */ `
    // wool twill: diagonal ribs of thread, fuzz, wear and dirt
    vec2 g = uv * 128.0;
    vec2 cell = floor(g), fc = fract(g);
    float warpOn = step(0.5, fract((cell.x + cell.y) * 0.25));
    float thread = warpOn > 0.5 ? sin(fc.x * 3.1416) : sin(fc.y * 3.1416);
    float fiber = pfbm2(uv * 512.0, vec2(512.0), 2) * 0.5 + 0.5;
    float blot = pfbm2(uv * 3.0, vec2(3.0), 5);
    float wear = smoothstep(0.25, 0.55, pfbm2(uv * 6.0 + 2.0, vec2(6.0), 5) + 0.1);
    float h = thread * 0.6 + fiber * 0.25 - wear * 0.2;
    o = vec4(0.5 + blot * 0.5 + thread * 0.12, h, 0.85 + fiber * 0.1, wear);`,
  bark: /* glsl */ `
    // deep vertical furrows with plates of bark between them
    vec2 warp = vec2(pfbm2(uv * vec2(4.0, 2.0), vec2(4.0, 2.0), 4), 0.0) * 0.08;
    float fur = pridge2(vec2(uv.x * 7.0, uv.y * 1.5) + warp * 6.0, vec2(7.0, 1.5), 4);
    vec3 w = pworley2(vec2(uv.x * 9.0, uv.y * 3.0) + warp, vec2(9.0, 3.0), 0.9);
    float plate = smoothstep(0.0, 0.2, w.y - w.x);
    float fine = pfbm2(uv * 80.0, vec2(80.0), 3);
    float h = fur * 0.55 + plate * 0.25 + fine * 0.08;
    float lichen = smoothstep(0.55, 0.75, pfbm2(uv * 5.0 + 1.3, vec2(5.0), 5) + 0.4);
    o = vec4(0.5 + (w.z - 0.5) * 0.3 + fine * 0.2, h, 0.85, lichen);`,
};

const SET_FRAG = (body) => /* glsl */ `
${NOISE}
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  vec4 o = vec4(0.0);
  ${body}
  gl_FragColor = clamp(o, 0.0, 1.0);
}`;

// tangent normal, cavity and occlusion from the height in channel G
const NORMAL_FRAG = /* glsl */ `
uniform sampler2D tA; uniform float uStr; uniform float uTexel;
varying vec2 vUv;
float H(vec2 o) { return texture(tA, vUv + o * uTexel).g; }
void main() {
  float l = H(vec2(-1, 0)), r = H(vec2(1, 0)), d = H(vec2(0, -1)), u = H(vec2(0, 1));
  float l2 = H(vec2(-2, 0)), r2 = H(vec2(2, 0)), d2 = H(vec2(0, -2)), u2 = H(vec2(0, 2));
  vec2 g = vec2((r - l) * 0.66 + (r2 - l2) * 0.17, (u - d) * 0.66 + (u2 - d2) * 0.17);
  vec3 n = normalize(vec3(-g * uStr, 1.0));
  float h0 = H(vec2(0));
  float blur = 0.0, wide = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    vec2 dir = vec2(cos(a), sin(a));
    blur += H(dir * 5.0);
    wide += H(dir * 18.0);
  }
  blur /= 12.0; wide /= 12.0;
  float cav = clamp(0.5 + (h0 - blur) * 3.0, 0.0, 1.0);
  float ao = clamp(1.0 - max(wide - h0, 0.0) * 2.2, 0.0, 1.0);
  gl_FragColor = vec4(n.xy * 0.5 + 0.5, cav, ao);
}`;

// The foliage atlas: four cells of 0.5 x 0.5. 0 blossom spray, 1 leaf spray, 2 grass tuft, 3 hanging moss and fern.
const ATLAS_FRAG = /* glsl */ `
${NOISE}
varying vec2 vUv;
float seg(vec2 p, vec2 a, vec2 b, float r) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
void main() {
  vec2 cell = floor(vUv * 2.0);
  vec2 p = fract(vUv * 2.0);
  float id = cell.x + cell.y * 2.0;
  vec4 o = vec4(0.0);
  if (id < 0.5) {
    // blossoms: a dense spray of small five petal flowers, crowded into clusters so the card reads as a
    // mass of bloom (no twigs drawn: from below, against the sky, any stroke on a card reads as wire; the
    // tree's own limbs carry the crown)
    vec2 q = p - 0.5;
    for (int i = 0; i < 150; i++) {
      vec2 r = hash22(vec2(float(i) * 1.7, 4.0));
      vec2 c = (r - 0.5) * 0.86;
      c *= 0.65 + 0.35 * hash12(r * 7.0);
      // (pulled toward five cluster hearts: blossom grows in bunches along the twigs)
      vec2 hc = (hash22(vec2(floor(hash12(r * 4.4) * 5.0), 9.0)) - 0.5) * 0.55;
      c = mix(c, hc + (c - hc) * 0.45, 0.55);
      if (length(c) > 0.45) continue;
      vec2 v = q - c;
      float rad = 0.028 + 0.02 * hash12(r * 3.1);
      if (length(v) > rad) continue;
      float a = atan(v.y, v.x) + hash12(r) * 6.28;
      float petal = rad * (0.62 + 0.38 * abs(cos(a * 2.5)));
      float dl = length(v);
      if (dl < petal) {
        float pink = hash12(r * 9.3);
        vec3 c0 = mix(vec3(0.98, 0.86, 0.9), vec3(0.93, 0.55, 0.66), pink * 0.8);
        c0 = mix(c0, vec3(1.0, 0.97, 0.94), smoothstep(0.6, 0.0, dl / petal) * 0.4);
        // (the heart is a soft blush, not a printed ring)
        c0 = mix(c0, vec3(0.86, 0.48, 0.52), smoothstep(0.3, 0.08, dl / petal) * 0.55);
        c0 *= 0.85 + 0.15 * (dl / petal);
        o = vec4(c0, 1.0);
      }
    }
  } else if (id < 1.5) {
    // leaves: pointed ellipses with a midrib
    vec2 q = p - 0.5;
    for (int i = 0; i < 46; i++) {
      vec2 r = hash22(vec2(float(i) * 2.3, 7.0));
      vec2 c = (r - 0.5) * 0.78;
      float ang = hash12(r * 5.1) * 6.2832;
      vec2 dir = vec2(cos(ang), sin(ang));
      vec2 v = q - c;
      vec2 lv = vec2(dot(v, dir), dot(v, vec2(-dir.y, dir.x)));
      float L = 0.07 + 0.04 * hash12(r * 2.2);
      float wdt = L * 0.42 * sqrt(max(0.0, 1.0 - pow(lv.x / L, 2.0))) * (1.0 - 0.3 * lv.x / L);
      if (abs(lv.x) < L && abs(lv.y) < wdt) {
        float rib = smoothstep(0.004, 0.0, abs(lv.y));
        float tone = hash12(r * 8.8);
        vec3 c0 = mix(vec3(0.20, 0.33, 0.08), vec3(0.42, 0.52, 0.14), tone);
        c0 *= 0.8 + 0.3 * (abs(lv.y) / max(wdt, 1e-4));
        c0 = mix(c0, vec3(0.55, 0.62, 0.28), rib * 0.6);
        o = vec4(c0, 1.0);
      }
    }
  } else if (id < 2.5) {
    // grass tuft: blades rising from the bottom centre and arching out
    for (int i = 0; i < 34; i++) {
      float r = hash12(vec2(float(i), 11.0));
      float r2 = hash12(vec2(float(i), 13.0));
      float lean = (r - 0.5) * 1.4;
      float hgt = 0.55 + r2 * 0.4;
      float t = clamp(p.y / hgt, 0.0, 1.0);
      if (p.y > hgt) continue;
      float x = 0.5 + (r - 0.5) * 0.12 + lean * t * t * 0.35;
      float w = 0.012 * (1.0 - t) + 0.002;
      if (abs(p.x - x) < w) {
        vec3 c0 = mix(vec3(0.16, 0.26, 0.07), vec3(0.62, 0.6, 0.3), t * (0.5 + r2 * 0.5));
        c0 *= 0.8 + 0.3 * (1.0 - abs(p.x - x) / w);
        o = vec4(c0, 1.0);
      }
    }
  } else {
    // hanging moss strands, fine and ragged
    for (int i = 0; i < 40; i++) {
      float r = hash12(vec2(float(i), 21.0));
      float r2 = hash12(vec2(float(i), 23.0));
      float len = 0.4 + r2 * 0.55;
      float t = (1.0 - p.y) / len;
      if (t > 1.0) continue;
      float x = 0.1 + r * 0.8 + sin(t * 9.0 + r * 30.0) * 0.015 * t;
      float w = 0.01 * (1.0 - t * 0.7) * (0.6 + 0.4 * sin(p.y * 220.0 + r * 50.0));
      if (abs(p.x - x) < w) {
        vec3 c0 = mix(vec3(0.3, 0.38, 0.14), vec3(0.55, 0.58, 0.32), r2) * (0.75 + 0.25 * t);
        o = vec4(c0, 1.0);
      }
    }
  }
  gl_FragColor = o;
}`;

// 3D cloud noise: R perlin worley, G B A worley at three frequencies (all tile in the unit cube)
const CLOUD3D_FRAG = /* glsl */ `
${NOISE}
uniform float uZ; uniform float uDetail;
varying vec2 vUv;
float wfbm(vec3 p, float f) {
  return 1.0 - (pworley3(p * f, vec3(f)) * 0.625 + pworley3(p * f * 2.0, vec3(f * 2.0)) * 0.25 + pworley3(p * f * 4.0, vec3(f * 4.0)) * 0.125);
}
void main() {
  vec3 p = vec3(vUv, uZ);
  if (uDetail > 0.5) {
    gl_FragColor = vec4(wfbm(p, 3.0), wfbm(p, 6.0), wfbm(p, 12.0), 1.0);
    return;
  }
  float pf = 0.0, a = 0.5, f = 4.0;
  for (int i = 0; i < 5; i++) { pf += a * pnoise3(p * f, vec3(f)); f *= 2.0; a *= 0.5; }
  pf = pf * 0.5 + 0.5;
  float w1 = wfbm(p, 4.0);
  float pw = clamp((pf - (1.0 - w1)) / max(1.0 - (1.0 - w1), 1e-3), 0.0, 1.0);
  pw = clamp(mix(pf, pw, 0.6), 0.0, 1.0);
  gl_FragColor = vec4(pw, w1, wfbm(p, 8.0), wfbm(p, 16.0));
}`;

// a general tiling noise: four independent fbm fields
const NOISE_FRAG = /* glsl */ `
${NOISE}
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  gl_FragColor = vec4(
    pfbm2(uv * 4.0, vec2(4.0), 6) * 0.5 + 0.5,
    pfbm2(uv * 8.0 + 3.1, vec2(8.0), 5) * 0.5 + 0.5,
    pworley2(uv * 12.0, vec2(12.0), 1.0).x,
    hash12(floor(uv * 256.0)));
}`;

// the cloud layer's coverage: R coverage, G towering, B low frequency variation
const WEATHER_FRAG = /* glsl */ `
${NOISE}
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  float cov = pfbm2(uv * 6.0, vec2(6.0), 6) * 0.5 + 0.5;
  float cov2 = 1.0 - pworley2(uv * 10.0, vec2(10.0), 0.9).x;
  float tower = smoothstep(0.62, 0.85, pfbm2(uv * 3.0 + 7.7, vec2(3.0), 5) * 0.5 + 0.5 + cov2 * 0.15);
  gl_FragColor = vec4(clamp(cov * 0.7 + cov2 * 0.45 - 0.1, 0.0, 1.0), tower, pfbm2(uv * 2.0 + 1.1, vec2(2.0), 4) * 0.5 + 0.5, 1.0);
}`;

export function makeTextures(renderer, q) {
  const N = q.soft ? 256 : q.phone ? 512 : 1024;
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  const run = (mat, rt, layer = 0) => {
    quad.material = mat;
    renderer.setRenderTarget(rt, layer);
    renderer.render(scene, cam);
  };
  const shader = (frag, uniforms = {}) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
  const out = {};
  const normalMat = shader(NORMAL_FRAG, { tA: { value: null }, uStr: { value: 1 }, uTexel: { value: 1 / N } });
  const strength = { stone: 9, moss: 7, metal: 3, cloth: 4, bark: 10 };
  for (const name of Object.keys(SETS)) {
    const a = target(N);
    const m = shader(SET_FRAG(SETS[name]));
    run(m, a);
    const n = target(N);
    normalMat.uniforms.tA.value = a.texture;
    normalMat.uniforms.uStr.value = strength[name] * (N / 1024);
    run(normalMat, n);
    out[name + 'A'] = a.texture;
    out[name + 'N'] = n.texture;
    m.dispose();
  }
  const atlas = target(q.soft ? 512 : 1024, { aniso: 4 });
  atlas.texture.wrapS = atlas.texture.wrapT = THREE.ClampToEdgeWrapping;
  run(shader(ATLAS_FRAG), atlas);
  out.atlas = atlas.texture;
  const noise = target(256, { aniso: 2 });
  run(shader(NOISE_FRAG), noise);
  out.noise = noise.texture;
  const weather = target(q.soft ? 128 : 512, { aniso: 1 });
  run(shader(WEATHER_FRAG), weather);
  out.weather = weather.texture;
  // 3D noise for the volumetric clouds
  const mk3 = (S, detail) => {
    const rt = new THREE.WebGL3DRenderTarget(S, S, S, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false });
    const t = rt.texture;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    const m = shader(CLOUD3D_FRAG, { uZ: { value: 0 }, uDetail: { value: detail } });
    for (let z = 0; z < S; z++) {
      m.uniforms.uZ.value = (z + 0.5) / S;
      run(m, rt, z);
    }
    return t;
  };
  out.cloud3D = mk3(q.soft ? 32 : q.phone ? 64 : 128, 0);
  out.cloudDetail = mk3(q.soft ? 16 : 32, 1);
  renderer.setRenderTarget(null);
  return out;
}
