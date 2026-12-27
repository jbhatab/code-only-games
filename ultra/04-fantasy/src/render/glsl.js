// Shared GLSL: hashes, periodic gradient and cellular noise, and small helpers. Periodic versions take a
// period in lattice cells so the textures generated from them tile without seams.

export const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }

// 2D gradient noise, period P (cells), range about [-1, 1]
float pnoise2(vec2 p, vec2 P) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 a = hash22(mod(i, P)) * 2.0 - 1.0;
  vec2 b = hash22(mod(i + vec2(1.0, 0.0), P)) * 2.0 - 1.0;
  vec2 c = hash22(mod(i + vec2(0.0, 1.0), P)) * 2.0 - 1.0;
  vec2 d = hash22(mod(i + vec2(1.0, 1.0), P)) * 2.0 - 1.0;
  float va = dot(a, f), vb = dot(b, f - vec2(1.0, 0.0)), vc = dot(c, f - vec2(0.0, 1.0)), vd = dot(d, f - vec2(1.0, 1.0));
  return 1.4 * mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y);
}
float pfbm2(vec2 p, vec2 P, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * pnoise2(p, P); p *= 2.0; P *= 2.0; a *= 0.5; }
  return s;
}
// ridged: sharp creases
float pridge2(vec2 p, vec2 P, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { if (i >= oct) break; float n = 1.0 - abs(pnoise2(p, P)); s += a * n * n; p *= 2.0; P *= 2.0; a *= 0.5; }
  return s;
}
// cellular: x = F1, y = F2, z = cell id hash
vec3 pworley2(vec2 p, vec2 P, float jitter) {
  vec2 i = floor(p), f = fract(p);
  float F1 = 9.0, F2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 c = mod(i + g, P);
    vec2 o = g + 0.5 + (hash22(c) - 0.5) * jitter - f;
    float d = dot(o, o);
    if (d < F1) { F2 = F1; F1 = d; id = hash12(c + 17.0); } else if (d < F2) F2 = d;
  }
  return vec3(sqrt(F1), sqrt(F2), id);
}
// 3D gradient noise, period P
float pnoise3(vec3 p, vec3 P) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(hash33(mod(i, P)) * 2.0 - 1.0, f);
  float n100 = dot(hash33(mod(i + vec3(1, 0, 0), P)) * 2.0 - 1.0, f - vec3(1, 0, 0));
  float n010 = dot(hash33(mod(i + vec3(0, 1, 0), P)) * 2.0 - 1.0, f - vec3(0, 1, 0));
  float n110 = dot(hash33(mod(i + vec3(1, 1, 0), P)) * 2.0 - 1.0, f - vec3(1, 1, 0));
  float n001 = dot(hash33(mod(i + vec3(0, 0, 1), P)) * 2.0 - 1.0, f - vec3(0, 0, 1));
  float n101 = dot(hash33(mod(i + vec3(1, 0, 1), P)) * 2.0 - 1.0, f - vec3(1, 0, 1));
  float n011 = dot(hash33(mod(i + vec3(0, 1, 1), P)) * 2.0 - 1.0, f - vec3(0, 1, 1));
  float n111 = dot(hash33(mod(i + vec3(1, 1, 1), P)) * 2.0 - 1.0, f - vec3(1, 1, 1));
  return 1.2 * mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float pworley3(vec3 p, vec3 P) {
  vec3 i = floor(p), f = fract(p);
  float F1 = 9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 o = g + hash33(mod(i + g, P)) - f;
    F1 = min(F1, dot(o, o));
  }
  return sqrt(F1);
}
// non periodic value noise for runtime use
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

export const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
