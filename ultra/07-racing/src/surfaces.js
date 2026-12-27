// Ground surfaces baked in Blender (blender/surfaces.py): sand, rock, asphalt,
// gravel, snow, forest floor, desert hardpack and mud. Each arrives as a height
// plane and an albedo plane; here they are unpacked, normals are rebuilt from
// the height, and all of them go into one texture array:
//   R, G  tangent normal x and y (0.5 = flat), B albedo x cavity (0.5 = as is), A height.
import * as THREE from 'three';
import { SURF_SIZE, SURF_NAMES, SURF_BUMP, SURF_DATA } from './gen/surfaces.js';

export const SURF = {};
SURF_NAMES.forEach((n, i) => { SURF[n] = i; });
// metres one tile covers in the world
export const SURF_TILE = { sand: 4, rock: 9, asphalt: 3, gravel: 3, snow: 6, forest: 3, hardpack: 4, mud: 3 };

export const surf = { tex: null };

async function inflate(b64) {
  const s = atob(b64);
  const bin = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') throw new Error('no DecompressionStream');
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function loadSurfaces(renderer) {
  const raw = await inflate(SURF_DATA);
  const N = SURF_SIZE, NN = N * N, L = SURF_NAMES.length;
  const out = new Uint8Array(NN * 4 * L);
  const h = new Uint8Array(NN), a = new Uint8Array(NN);
  for (let l = 0; l < L; l++) {
    const ph = raw.subarray((l * 2) * NN, (l * 2 + 1) * NN);
    const pa = raw.subarray((l * 2 + 1) * NN, (l * 2 + 2) * NN);
    // undo the left neighbour deltas
    for (let y = 0; y < N; y++) {
      let vh = 0, va = 0;
      const r = y * N;
      for (let x = 0; x < N; x++) {
        vh = (vh + ph[r + x]) & 255; va = (va + pa[r + x]) & 255;
        h[r + x] = vh; a[r + x] = va;
      }
    }
    const k = (SURF_BUMP[l] * N) / 64 / 255 * 0.5;
    const o = l * NN * 4;
    for (let y = 0; y < N; y++) {
      const yu = ((y + 1) % N) * N, yd = ((y + N - 1) % N) * N, r = y * N;
      for (let x = 0; x < N; x++) {
        const xr = (x + 1) % N, xl = (x + N - 1) % N;
        const nx = -(h[r + xr] - h[r + xl]) * k;
        const ny = -(h[yu + x] - h[yd + x]) * k;
        const il = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        const i = o + (r + x) * 4;
        out[i] = (nx * il * 0.5 + 0.5) * 255 + 0.5;
        out[i + 1] = (ny * il * 0.5 + 0.5) * 255 + 0.5;
        out[i + 2] = a[r + x];
        out[i + 3] = h[r + x];
      }
    }
  }
  const tex = new THREE.DataArrayTexture(out, N, N, L);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  surf.tex = tex;
  return tex;
}

// GLSL: sample one layer in world metres with a second rotated, rescaled copy
// blended in by a slow noise so the tiling never shows. Returns tangent normal
// xy (-1..1), albedo factor (1 = unchanged) and height.
export const SURF_GLSL = /* glsl */ `
uniform highp sampler2DArray uSurf;
const mat2 SURF_R = mat2(0.8, 0.6, -0.6, 0.8);
vec4 surfDecode(vec4 t) { return vec4(t.xy * 2.0 - 1.0, t.z * 2.0, t.w); }
// dpx, dpy: screen derivatives of p, taken outside any branch
vec4 surfAt(float layer, vec2 p, vec2 dpx, vec2 dpy, float tile, float mixv) {
  vec2 uv = p / tile;
  vec2 gx = dpx / tile, gy = dpy / tile;
  vec4 a = surfDecode(textureGrad(uSurf, vec3(uv, layer), gx, gy));
  vec2 uv2 = SURF_R * uv * 0.61 + vec2(0.37, 0.71);
  vec4 b = surfDecode(textureGrad(uSurf, vec3(uv2, layer), SURF_R * gx * 0.61, SURF_R * gy * 0.61));
  b.xy = b.xy * SURF_R; // back into world axes
  float w = clamp((mixv - 0.5) * 3.0 + (b.w - a.w) * 1.5 + 0.5, 0.0, 1.0);
  return mix(a, b, w);
}
vec4 surfOne(float layer, vec2 p, vec2 dpx, vec2 dpy, float tile) {
  return surfDecode(textureGrad(uSurf, vec3(p / tile, layer), dpx / tile, dpy / tile));
}
`;
