// Rendering core: renderer, shared uniforms, shared GLSL, procedural textures.
import * as THREE from 'three';
import { makeRng, clamp } from './util.js';

export const isTest = /[?&]test=1/.test(location.search);
export const isTouch = (('ontouchstart' in window) || navigator.maxTouchPoints > 0) && matchMedia('(pointer: coarse)').matches;
export const isPhone = isTouch || Math.min(screen.width, screen.height) < 600;

// sRGB hex to linear rgb array
export function lin(hex) {
  const c = new THREE.Color(hex);
  return [Math.pow(c.r, 2.2), Math.pow(c.g, 2.2), Math.pow(c.b, 2.2)];
}
export function linV(hex, k = 1) {
  const a = lin(hex);
  return new THREE.Vector3(a[0] * k, a[1] * k, a[2] * k);
}

// One set of uniforms shared by every material in the game.
export const U = {
  uTime: { value: 0 },
  uCamPos: { value: new THREE.Vector3() },
  uExt: { value: new THREE.Vector3(0.03, 0.014, 0.011) },
  uFogUp: { value: new THREE.Vector3(0.3, 0.6, 0.7) },
  uFogHoriz: { value: new THREE.Vector3(0.05, 0.3, 0.4) },
  uFogDown: { value: new THREE.Vector3(0.01, 0.06, 0.12) },
  uExposure: { value: 1.0 },
  uLampPos: { value: new THREE.Vector4(0, 0, 0, 0) },
  uLampDir: { value: new THREE.Vector4(0, 0, -1, 0.8) },
  uLampP: { value: new THREE.Vector4(30, 0.95, 0, 0) },
  uPLp: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 9999, 0, 1)) },
  uPLc: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 0)) },
  uWave: { value: new THREE.Vector4(0, -350, 0, -100) },
  uPulse: { value: new THREE.Vector4(0, -350, 0, 999) },
  uCaustic: { value: null },
  uNoiseTex: { value: null },
  uCurrent: { value: new THREE.Vector3(0.4, 0, 0.2) },
  uSunK: { value: 1 },
};

// Shared GLSL: water light, fog, lamp, tone.
export const GLSL_COMMON = /* glsl */`
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uExt;
uniform vec3 uFogUp;
uniform vec3 uFogHoriz;
uniform vec3 uFogDown;
uniform float uExposure;
uniform vec4 uLampPos;
uniform vec4 uLampDir;
uniform vec4 uLampP;
uniform vec4 uPLp[4];
uniform vec4 uPLc[4];
uniform vec4 uWave;
uniform vec4 uPulse;
uniform sampler2D uCaustic;
uniform sampler2D uNoiseTex;
uniform vec3 uCurrent;
uniform float uSunK;

vec3 sunAt(float y) {
  float d = max(-y, 0.0);
  return vec3(1.0, 0.97, 0.9) * exp(-d * vec3(0.02, 0.0105, 0.0085)) * 1.7 * uSunK;
}
vec3 skyAmbient(float y, float ny) {
  float d = max(-y, 0.0);
  vec3 top = vec3(0.22, 0.55, 0.66) * exp(-d * vec3(0.034, 0.0150, 0.0112));
  vec3 bot = top * vec3(0.16, 0.24, 0.30);
  // below the sunlight a faint blue fill stands in for scattered biolight
  vec3 deep = mix(vec3(0.0035, 0.0075, 0.016), vec3(0.006, 0.015, 0.03), smoothstep(120.0, 260.0, d));
  return mix(bot, top, ny * 0.5 + 0.5) + deep * (0.75 + 0.25 * ny);
}
vec3 lampAt(vec3 p, vec3 n, out float inCone) {
  vec3 L = uLampPos.xyz - p;
  float dist = length(L);
  L /= max(dist, 1e-3);
  float c = dot(-L, uLampDir.xyz);
  float cone = smoothstep(uLampDir.w, uLampP.y, c) * 0.9 + 0.1 * smoothstep(uLampDir.w - 0.25, uLampDir.w, c);
  float att = uLampPos.w / (1.0 + dist * dist * 0.010) * (1.0 - smoothstep(uLampP.x * 0.5, uLampP.x, dist));
  inCone = cone * att;
  vec3 tr = exp(-dist * vec3(0.045, 0.02, 0.016));
  return vec3(1.0, 0.92, 0.80) * tr * cone * att * max(dot(n, L), 0.0);
}
vec3 pointLights(vec3 p, vec3 n) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec3 L = uPLp[i].xyz - p;
    float d = length(L);
    float a = max(1.0 - d / uPLp[i].w, 0.0);
    s += uPLc[i].rgb * a * a * max(dot(n, L / max(d, 1e-3)) * 0.75 + 0.25, 0.0);
  }
  return s;
}
vec3 fogColor(vec3 dir) {
  float up = dir.y;
  return up > 0.0 ? mix(uFogHoriz, uFogUp, smoothstep(0.0, 0.95, up)) : mix(uFogHoriz, uFogDown, smoothstep(0.0, 0.85, -up));
}
vec3 water(vec3 col, vec3 p) {
  vec3 v = p - uCamPos;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-3);
  vec3 T = exp(-dist * uExt);
  return col * T + fogColor(dir) * (1.0 - T);
}
vec3 caustics(vec3 p) {
  vec2 uv = p.xz * 0.085 + p.y * 0.02;
  float t = uTime * 0.045;
  vec2 w = texture2D(uNoiseTex, uv * 0.21 + vec2(t * 0.3, -t * 0.2)).rg - 0.5;
  uv += w * 0.22;
  float a = texture2D(uCaustic, uv + vec2(t, t * 0.6)).r;
  float b = texture2D(uCaustic, uv * 0.83 + vec2(-t * 0.7, t * 0.9) + 0.37).r;
  float c = a * b * 2.2 + (a + b) * 0.18;
  return vec3(c * 1.7, c * 1.9, c * 1.8);
}
`;

// Fragment-only additions: tone mapping, gamma and dithering.
export const GLSL_FRAG = GLSL_COMMON + /* glsl */`
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 finalize(vec3 c) {
  c *= uExposure;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  c += (hash12(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 255.0 * 1.5;
  return c;
}
`;

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------
function makeCausticTex(size = 256) {
  // Photon mapping: rays fall through a wavy, tileable surface and bend toward
  // its troughs; counting where they land draws real caustic networks.
  const rng = makeRng(77);
  const waves = [];
  for (let i = 0; i < 9; i++) {
    const kx = Math.round((rng() * 2 - 1) * 5), ky = Math.round((rng() * 2 - 1) * 5);
    if (!kx && !ky) continue;
    waves.push([kx, ky, rng() * Math.PI * 2, 1 / Math.hypot(kx, ky)]);
  }
  const acc = new Float32Array(size * size);
  const R = size * 2; // rays per side
  const k = 0.085; // refraction strength
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < R; i++) {
      const u = (i + 0.5) / R, v = (j + 0.5) / R;
      let gx = 0, gy = 0;
      for (const w of waves) {
        const ph = (w[0] * u + w[1] * v) * Math.PI * 2 + w[2];
        const c = Math.cos(ph) * w[3];
        gx += c * w[0]; gy += c * w[1];
      }
      let x = (u + gx * k / 6) * size, y = (v + gy * k / 6) * size;
      x = ((x % size) + size) % size; y = ((y % size) + size) % size;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const x1 = (x0 + 1) % size, y1 = (y0 + 1) % size;
      acc[y0 * size + x0] += (1 - fx) * (1 - fy); acc[y0 * size + x1] += fx * (1 - fy);
      acc[y1 * size + x0] += (1 - fx) * fy; acc[y1 * size + x1] += fx * fy;
    }
  }
  // soften by one texel and map density to brightness
  const data = new Uint8Array(size * size * 4);
  const mean = (R * R) / (size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const w = (dx ? 1 : 2) * (dy ? 1 : 2);
        s += acc[((y + dy + size) % size) * size + ((x + dx + size) % size)] * w;
      }
      s /= 16 * mean;
      const c = clamp((s - 0.55) * 0.55, 0, 1);
      const i4 = (y * size + x) * 4;
      data[i4] = Math.round(Math.pow(c, 0.9) * 255);
      data[i4 + 1] = Math.round(clamp(s * 0.4, 0, 1) * 255);
      data[i4 + 2] = 0; data[i4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Periodic value noise for a tileable texture.
function periodicNoise(size, period, seed) {
  const rng = makeRng(seed);
  const lat = new Float32Array(period * period);
  for (let i = 0; i < lat.length; i++) lat[i] = rng();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x / size * period, fy = y / size * period;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      let tx = fx - ix, ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = lat[(iy % period) * period + (ix % period)];
      const b = lat[(iy % period) * period + ((ix + 1) % period)];
      const c = lat[((iy + 1) % period) * period + (ix % period)];
      const d = lat[((iy + 1) % period) * period + ((ix + 1) % period)];
      out[y * size + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
  return out;
}
function makeNoiseTex(size = 128) {
  const layers = [];
  for (let c = 0; c < 4; c++) {
    const acc = new Float32Array(size * size);
    let amp = 0.5, tot = 0;
    for (let o = 0; o < 4; o++) {
      const p = (4 << o) << (c === 0 ? 0 : c === 1 ? 1 : c === 2 ? 2 : 0);
      const pp = Math.min(p, size);
      const n = periodicNoise(size, pp, 100 + c * 10 + o);
      for (let i = 0; i < acc.length; i++) acc[i] += n[i] * amp;
      tot += amp; amp *= 0.5;
    }
    for (let i = 0; i < acc.length; i++) acc[i] /= tot;
    layers.push(acc);
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 4; c++) {
      // stretch contrast around the mean
      const v = clamp((layers[c][i] - 0.5) * 1.8 + 0.5, 0, 1);
      data[i * 4 + c] = Math.round(v * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------
export const gfx = {
  renderer: null, scene: null, camera: null, canvas: null,
  baseDpr: 1, scale: 1, w: 1, h: 1, frameMs: 16, slowFrames: 0, fastFrames: 0,
  lastCalls: 0, lastTris: 0,
};

export function initGfx(container) {
  const canvas = document.createElement('canvas');
  canvas.id = 'gl';
  container.insertBefore(canvas, container.firstChild);
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: !isPhone, alpha: false, powerPreference: 'high-performance',
    preserveDrawingBuffer: isTest, stencil: false,
  });
  renderer.info.autoReset = false;
  renderer.autoClear = true;
  renderer.setClearColor(0x02060c, 1);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = true;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 900);
  gfx.renderer = renderer; gfx.scene = scene; gfx.camera = camera; gfx.canvas = canvas;
  gfx.baseDpr = Math.min(window.devicePixelRatio || 1, isPhone ? 1.5 : 2);
  U.uCaustic.value = makeCausticTex(isPhone ? 192 : 256);
  U.uNoiseTex.value = makeNoiseTex(128);
  resize();
  return gfx;
}

export function resize() {
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  gfx.w = w; gfx.h = h;
  gfx.renderer.setPixelRatio(gfx.baseDpr * gfx.scale);
  gfx.renderer.setSize(w, h, false);
  gfx.canvas.style.width = w + 'px';
  gfx.canvas.style.height = h + 'px';
  const cam = gfx.camera;
  cam.aspect = w / h;
  // keep a comfortable horizontal view in portrait, a cinematic one in landscape
  const aspect = w / h;
  let vfov = 60;
  if (aspect < 1) {
    const hfov = 64 * Math.PI / 180;
    vfov = 2 * Math.atan(Math.tan(hfov / 2) / aspect) * 180 / Math.PI;
    vfov = Math.min(vfov, 84);
  } else if (aspect > 1.9) vfov = 52;
  cam.fov = vfov;
  cam.updateProjectionMatrix();
}

// Called once per drawn frame with the real frame time: lowers the resolution when slow.
export function adaptResolution(ms) {
  if (isTest) return;
  gfx.frameMs = gfx.frameMs * 0.9 + ms * 0.1;
  if (gfx.frameMs > 21) { gfx.slowFrames++; gfx.fastFrames = 0; }
  else if (gfx.frameMs < 14.5) { gfx.fastFrames++; gfx.slowFrames = 0; }
  else { gfx.slowFrames = 0; gfx.fastFrames = 0; }
  if (gfx.slowFrames > 40 && gfx.scale > 0.5) {
    gfx.scale = Math.max(0.5, gfx.scale * 0.85); gfx.slowFrames = 0; gfx.frameMs = 16; resize();
  } else if (gfx.fastFrames > 240 && gfx.scale < 1) {
    gfx.scale = Math.min(1, gfx.scale * 1.1); gfx.fastFrames = 0; resize();
  }
}

// Water color by depth (linear rgb); used for fog and clear color.
const WATER_KEYS = [
  [0, [0.26, 0.66, 0.70]],
  [25, [0.075, 0.40, 0.50]],
  [60, [0.030, 0.22, 0.36]],
  [100, [0.014, 0.10, 0.24]],
  [150, [0.006, 0.040, 0.12]],
  [200, [0.0028, 0.016, 0.050]],
  [280, [0.0015, 0.007, 0.022]],
  [380, [0.0012, 0.0045, 0.012]],
];
export function waterColorAt(depth, out) {
  const d = Math.max(0, depth);
  for (let i = 1; i < WATER_KEYS.length; i++) {
    if (d <= WATER_KEYS[i][0] || i === WATER_KEYS.length - 1) {
      const a = WATER_KEYS[i - 1], b = WATER_KEYS[i];
      const t = clamp((d - a[0]) / (b[0] - a[0]), 0, 1);
      out.set(a[1][0] + (b[1][0] - a[1][0]) * t, a[1][1] + (b[1][1] - a[1][1]) * t, a[1][2] + (b[1][2] - a[1][2]) * t);
      return out;
    }
  }
  return out;
}
