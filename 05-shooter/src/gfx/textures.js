// Every texture in the game is painted here at load time by a fragment shader into a render target (with mips).
// Tileable value and cellular noise, then each material is layered from it: board formed concrete, tread plate
// steel, grating, slag crust, grime for machines, and the planet.

import * as THREE from 'three';

const NOISE = /* glsl */`
precision highp float;
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash22(vec2 p) { float n = hash21(p); return vec2(n, hash21(p + n + 17.17)); }
// periodic value noise: period in cells
float pnoise(vec2 p, vec2 per) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(mod(i, per)), b = hash21(mod(i + vec2(1, 0), per));
  float c = hash21(mod(i + vec2(0, 1), per)), d = hash21(mod(i + vec2(1, 1), per));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, vec2 per, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * pnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; }
  return s;
}
float ridged(vec2 p, vec2 per, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * (1.0 - abs(pnoise(p, per) * 2.0 - 1.0)); p *= 2.0; per *= 2.0; a *= 0.5; }
  return s;
}
// periodic cellular noise: x = distance to nearest, y = to second nearest, z = cell id
vec3 cells(vec2 p, vec2 per) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    vec2 o = hash22(mod(i + g, per));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = hash21(mod(i + g, per) + 3.1); } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
`;

const VS = `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Baker {
  constructor(renderer) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(g, null);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }
  bake(size, body, opts = {}) {
    const w = opts.w || size, h = opts.h || size;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: opts.float ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: opts.mips !== false, minFilter: opts.mips !== false ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter, wrapS: opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping, wrapT: opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping,
      depthBuffer: false, colorSpace: opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    });
    rt.texture.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS,
      fragmentShader: NOISE + `in vec2 vUv; out vec4 outColor; uniform vec2 uRes;\n` + body,
      uniforms: Object.assign({ uRes: { value: new THREE.Vector2(w, h) } }, opts.uniforms || {}),
      depthTest: false, depthWrite: false,
    });
    this.mesh.material = mat;
    const prev = this.r.getRenderTarget();
    this.r.setRenderTarget(rt);
    this.r.render(this.scene, this.cam);
    this.r.setRenderTarget(prev);
    mat.dispose();
    rt.texture.anisotropy = opts.aniso || 1;
    rt.texture.needsUpdate = false;
    return rt.texture;
  }
}

// height functions shared by the albedo and normal passes of each surface
const CONCRETE_H = /* glsl */`
// one tile = 4 m: board formed concrete with tie holes, cracks and wear
float concH(vec2 uv) {
  vec2 p = uv * 4.0;
  float boards = smoothstep(0.0, 0.025, abs(fract(p.y * 2.0) - 0.5) * 2.0 - 0.94) ;
  float grainB = fbm(vec2(uv.x * 40.0, uv.y * 3.0), vec2(40.0, 3.0), 4) * 0.25;
  float big = fbm(uv * 6.0, vec2(6.0), 5);
  float pits = smoothstep(0.62, 0.7, pnoise(uv * 90.0, vec2(90.0))) * 0.4;
  vec2 tie = fract(p * vec2(1.0, 1.0)) - 0.5;
  float holes = smoothstep(0.05, 0.035, length(tie));
  float crack = smoothstep(0.035, 0.0, abs(fbm(uv * 3.0 + 7.0, vec2(3.0), 5) - 0.5)) * smoothstep(0.45, 0.7, fbm(uv * 2.0 + 3.0, vec2(2.0), 3));
  return 0.55 + big * 0.25 + grainB * (0.6 + big) * 0.6 - boards * 0.35 - pits * 0.3 - holes * 0.7 - crack * 0.5;
}
`;

export function makeTextures(renderer, quality) {
  const B = new Baker(renderer);
  const S = quality > 0 ? 1024 : 512;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const T = {};

  // ---------- concrete ----------
  T.concA = B.bake(S, CONCRETE_H + /* glsl */`
  void main() {
    vec2 uv = vUv;
    float h = concH(uv);
    float big = fbm(uv * 3.0 + 11.0, vec2(3.0), 5);
    float stains = smoothstep(0.5, 0.85, fbm(vec2(uv.x * 14.0, uv.y * 2.0) + 5.0, vec2(14.0, 2.0), 5)) * 0.6;
    float speck = smoothstep(0.75, 0.85, pnoise(uv * 160.0, vec2(160.0)));
    vec3 base = mix(vec3(0.24, 0.25, 0.26), vec3(0.40, 0.41, 0.41), big);
    base *= 0.82 + h * 0.3;
    base = mix(base, base * vec3(0.6, 0.6, 0.62), stains);
    base = mix(base, vec3(0.62, 0.6, 0.56), speck * 0.25);
    float rough = clamp(0.78 + (fbm(uv * 12.0, vec2(12.0), 4) - 0.5) * 0.3 - stains * 0.18, 0.35, 0.95);
    outColor = vec4(base, rough);
  }`, { srgb: true, aniso });
  T.concN = B.bake(S, CONCRETE_H + /* glsl */`
  void main() {
    vec2 e = vec2(1.0) / uRes;
    float h = concH(vUv);
    float hx = concH(vUv + vec2(e.x, 0.0)) - concH(vUv - vec2(e.x, 0.0));
    float hy = concH(vUv + vec2(0.0, e.y)) - concH(vUv - vec2(0.0, e.y));
    vec3 n = normalize(vec3(-hx * 5.0, -hy * 5.0, 1.0));
    outColor = vec4(n * 0.5 + 0.5, h);
  }`, { aniso });

  // ---------- steel floor plate: 2 m panels, tread pattern, bolts, rust, oil ----------
  const STEEL_H = /* glsl */`
  float steelH(vec2 uv) {
    vec2 p = uv * 2.0; // 1 m panels on a 2 m tile
    vec2 f = fract(p);
    float seam = smoothstep(0.0, 0.012, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
    // diamond tread
    vec2 q = uv * 26.0;
    vec2 cell = fract(q) - 0.5;
    float flip = mod(floor(q.x) + floor(q.y), 2.0);
    vec2 r = flip > 0.5 ? cell : cell.yx;
    float tread = smoothstep(0.1, 0.05, abs(r.x + r.y * 0.25) ) * smoothstep(0.42, 0.3, length(r * vec2(0.6, 1.6)));
    vec2 b = abs(f - 0.5) - 0.44;
    float bolts = smoothstep(0.022, 0.012, length(max(abs(f - 0.5) - 0.44, 0.0) - 0.0) ) ;
    float bolt = smoothstep(0.03, 0.015, length(abs(f - 0.5) - vec2(0.44)));
    float dent = fbm(uv * 5.0, vec2(5.0), 4) * 0.2;
    return 0.5 + tread * 0.25 * seam + bolt * 0.35 - (1.0 - seam) * 0.5 + dent;
  }`;
  T.steelA = B.bake(S, STEEL_H + /* glsl */`
  void main() {
    vec2 uv = vUv;
    float h = steelH(uv);
    float wear = fbm(uv * 8.0, vec2(8.0), 5);
    float rust = smoothstep(0.55, 0.8, fbm(uv * 4.0 + 9.0, vec2(4.0), 6));
    float oil = smoothstep(0.55, 0.75, fbm(uv * 3.0 + 1.0, vec2(3.0), 4));
    vec3 steel = mix(vec3(0.33, 0.35, 0.37), vec3(0.55, 0.57, 0.6), wear);
    steel = mix(steel, vec3(0.75, 0.77, 0.8), smoothstep(0.62, 0.75, h) * 0.6);
    steel = mix(steel, vec3(0.2, 0.12, 0.08), rust * 0.45);
    steel = mix(steel, vec3(0.06, 0.06, 0.07), oil * 0.75);
    float rough = clamp(0.42 + wear * 0.25 + rust * 0.35 - oil * 0.3 - smoothstep(0.62, 0.75, h) * 0.2, 0.12, 0.95);
    outColor = vec4(steel, rough);
  }`, { srgb: true, aniso });
  T.steelN = B.bake(S, STEEL_H + /* glsl */`
  void main() {
    vec2 e = vec2(1.0) / uRes;
    float h = steelH(vUv);
    float hx = steelH(vUv + vec2(e.x, 0.0)) - steelH(vUv - vec2(e.x, 0.0));
    float hy = steelH(vUv + vec2(0.0, e.y)) - steelH(vUv - vec2(0.0, e.y));
    vec3 n = normalize(vec3(-hx * 3.0, -hy * 3.0, 1.0));
    // metalness in alpha: rust is not metal
    float rust = smoothstep(0.55, 0.8, fbm(vUv * 4.0 + 9.0, vec2(4.0), 6));
    outColor = vec4(n * 0.5 + 0.5, 1.0 - rust * 0.85);
  }`, { aniso });

  // ---------- painted wall panels: dark blue grey paint, chipped to steel at edges, hazard bands ----------
  T.paintA = B.bake(S >> 1, /* glsl */`
  void main() {
    vec2 uv = vUv;
    float edge = 1.0 - smoothstep(0.0, 0.08, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
    float chip = smoothstep(0.72, 0.76, fbm(uv * 14.0, vec2(14.0), 6) + edge * 0.2) * 0.6;
    float dirt = fbm(uv * 3.0 + 2.0, vec2(3.0), 5);
    float streak = smoothstep(0.5, 0.9, fbm(vec2(uv.x * 30.0, uv.y * 2.0), vec2(30.0, 2.0), 4));
    vec3 paint = vec3(0.12, 0.16, 0.2) * (0.85 + dirt * 0.3);
    paint = mix(paint, paint * 0.55, streak * 0.6);
    vec3 col = mix(paint, vec3(0.26, 0.28, 0.3), chip);
    float rough = mix(0.62 + dirt * 0.2, 0.35, chip);
    outColor = vec4(col, rough);
  }`, { srgb: true, aniso });

  // ---------- micro grime for machines and guns: x scratches, y grime, z fine noise, w cavity dirt ----------
  T.grime = B.bake(512, /* glsl */`
  void main() {
    vec2 uv = vUv;
    float scr = 0.0;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 1.7 + 0.4;
      vec2 d = vec2(cos(a), sin(a));
      vec2 q = vec2(dot(uv, d), dot(uv, vec2(-d.y, d.x)));
      float line = smoothstep(0.985, 1.0, pnoise(vec2(q.x * 3.0, q.y * 220.0) + float(i) * 13.0, vec2(3.0, 220.0)));
      scr = max(scr, line * smoothstep(0.4, 0.7, pnoise(q * 6.0 + float(i), vec2(6.0))));
    }
    float grime = fbm(uv * 6.0, vec2(6.0), 6);
    float fine = pnoise(uv * 128.0, vec2(128.0));
    float spots = smoothstep(0.62, 0.7, fbm(uv * 14.0 + 4.0, vec2(14.0), 4));
    outColor = vec4(scr, grime, fine, spots);
  }`, {});

  // ---------- slag crust: x crust cracks (bright where molten shows), y cell id, z heat variation ----------
  T.slag = B.bake(512, /* glsl */`
  void main() {
    vec2 uv = vUv;
    vec3 c = cells(uv * 9.0, vec2(9.0));
    float crack = smoothstep(0.0, 0.16, c.y - c.x);
    vec3 c2 = cells(uv * 23.0 + 3.0, vec2(23.0));
    float crack2 = smoothstep(0.0, 0.12, c2.y - c2.x);
    float heat = fbm(uv * 5.0, vec2(5.0), 5);
    outColor = vec4(crack * (0.6 + 0.4 * crack2), c.z, heat, crack2);
  }`, {});

  // ---------- puddles / wetness mask (large scale) ----------
  T.wet = B.bake(256, /* glsl */`
  void main() {
    float n = fbm(vUv * 5.0, vec2(5.0), 6);
    float n2 = fbm(vUv * 17.0 + 3.0, vec2(17.0), 4);
    outColor = vec4(smoothstep(0.5, 0.6, n + (n2 - 0.5) * 0.25), n, n2, 1.0);
  }`, {});

  return T;
}

// The planet: an ocean world with ice caps and storm bands, painted equirectangular.
export function makePlanet(renderer) {
  const B = new Baker(renderer);
  const tex = B.bake(0, /* glsl */`
  void main() {
    vec2 uv = vUv;
    float lat = (uv.y - 0.5) * 3.14159;
    vec2 p = vec2(uv.x * 8.0, uv.y * 4.0);
    float cont = fbm(p * 1.0 + vec2(3.0, 1.0), vec2(8.0, 4.0), 7);
    float land = smoothstep(0.56, 0.6, cont);
    float ice = smoothstep(0.78, 0.9, abs(uv.y - 0.5) * 2.0 + (fbm(p * 2.0, vec2(16.0, 8.0), 4) - 0.5) * 0.3);
    vec3 deep = vec3(0.02, 0.07, 0.17), shallow = vec3(0.05, 0.2, 0.35);
    vec3 ocean = mix(deep, shallow, smoothstep(0.42, 0.56, cont));
    vec3 ground = mix(vec3(0.19, 0.2, 0.18), vec3(0.34, 0.31, 0.27), fbm(p * 4.0, vec2(32.0, 16.0), 4));
    vec3 col = mix(ocean, ground, land);
    col = mix(col, vec3(0.82, 0.88, 0.94), ice);
    // clouds in alpha: banded swirls
    vec2 q = p + vec2(fbm(p * 1.5 + 4.0, vec2(12.0, 6.0), 5), fbm(p * 1.5 + 9.0, vec2(12.0, 6.0), 5)) * 1.6;
    float cl = fbm(vec2(q.x * 1.0, q.y * 2.2), vec2(8.0, 8.8), 7);
    float clouds = smoothstep(0.48, 0.72, cl) * (0.75 + 0.25 * sin(lat * 6.0));
    outColor = vec4(col, clouds);
  }`, { w: 1024, h: 512, srgb: false, clamp: false });
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
