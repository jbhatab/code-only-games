// Boulders sculpted and baked in Blender (blender/rocks.py): two shapes and a
// light far mesh, with baked normals, occlusion and curvature in one atlas.
import * as THREE from 'three';
import { ROCK_ATLAS_SIZE, ROCK_MESHES, ROCK_ATLAS, ROCK_MESH_DATA } from './gen/rocks.js';
import { patchMaterial } from './atmo.js';
import { surf, SURF, SURF_GLSL } from './surfaces.js';

async function inflate(b64) {
  const s = atob(b64);
  const bin = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const rocks = { normal: null, occ: null, geo: {} };

export async function loadRocks(renderer) {
  const [W, H] = ROCK_ATLAS_SIZE;
  const N = W * H;
  const raw = await inflate(ROCK_ATLAS);
  const pl = [];
  for (let k = 0; k < 4; k++) {
    const src = raw.subarray(k * N, (k + 1) * N), out = new Uint8Array(N);
    for (let y = 0; y < H; y++) { let v = 0; for (let x = 0; x < W; x++) { v = (v + src[y * W + x]) & 255; out[y * W + x] = v; } }
    pl.push(out);
  }
  const nrm = new Uint8Array(N * 4), occ = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const nx = pl[0][i] / 127.5 - 1, ny = pl[1][i] / 127.5 - 1;
    nrm[i * 4] = pl[0][i]; nrm[i * 4 + 1] = pl[1][i];
    nrm[i * 4 + 2] = (Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * 0.5 + 0.5) * 255; nrm[i * 4 + 3] = 255;
    occ[i * 4] = pl[2][i]; occ[i * 4 + 1] = pl[3][i]; occ[i * 4 + 2] = 0; occ[i * 4 + 3] = 255;
  }
  const mk = (d) => {
    const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    return t;
  };
  rocks.normal = mk(nrm);
  rocks.occ = mk(occ);
  const m = await inflate(ROCK_MESH_DATA);
  let off = 0;
  const take = (bytes) => { const b = m.slice(off, off + bytes); off += bytes; return b.buffer; };
  for (const meta of ROCK_MESHES) {
    const nv = meta.verts, nt = meta.tris;
    const q = new Uint16Array(take(nv * 6));
    const n8 = new Int8Array(take(nv * 3));
    const uq = new Uint16Array(take(nv * 4));
    const idx = new Uint16Array(take(nt * 6));
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = meta.lo[k] + (q[i * 3 + k] / 65535) * meta.span[k];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n8, 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(uq, 2, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    rocks.geo[meta.name] = g;
  }
  return rocks;
}

// Baked normals and occlusion, triplanar stone grain from the ground set,
// dust settled in the hollows, snow on top in the high country.
export function makeRockMaterial(lod) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0, normalMap: rocks.normal, aoMap: rocks.occ, aoMapIntensity: 1.0 });
  const lodU = { value: new THREE.Vector4(...lod) };
  mat.userData.lod = lodU;
  patchMaterial(mat, (shader) => {
    shader.uniforms.uLod = lodU;
    shader.uniforms.uSurf = { value: surf.tex };
    shader.uniforms.uOcc = { value: rocks.occ };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform vec3 uCamPos;
uniform vec4 uLod;
varying vec2 vLod;
varying vec3 vWP;
varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float dc = distance(ip.xz, uCamPos.xz);
  vLod = vec2(smoothstep(uLod.x, uLod.y, dc), smoothstep(uLod.z, uLod.w, dc));
}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vLod;
varying vec3 vWP;
varying vec3 vWN;
uniform sampler2D uOcc;
uniform float uSnow, uSnowLine, uWet;
${SURF_GLSL}
float ditherHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  float hd = ditherHash(floor(gl_FragCoord.xy));
  if (hd >= vLod.x || hd < vLod.y) discard;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec3 N = normalize(vWN);
  vec3 bw = pow(abs(N), vec3(4.0)); bw /= dot(bw, vec3(1.0));
  vec3 dx = dFdx(vWP), dy = dFdy(vWP);
  float T = 4.0;
  vec4 g = surfOne(${SURF.rock}.0, vWP.zy, dx.zy, dy.zy, T) * bw.x + surfOne(${SURF.rock}.0, vWP.xy, dx.xy, dy.xy, T) * bw.z + surfOne(${SURF.rock}.0, vWP.xz, dx.xz, dy.xz, T) * bw.y;
  vec2 oc = texture2D(uOcc, vAoMapUv).rg;
  diffuseColor.rgb *= mix(1.0, g.z, 0.8) * 0.55;
  // edges catch light and wear pale, hollows hold dark grit
  diffuseColor.rgb *= 0.75 + 0.5 * oc.g;
  // dust or sand settles on the tops
  float top = smoothstep(0.55, 0.9, N.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.15, 1.05, 0.9), top * 0.4);
  float snowy = max(smoothstep(uSnowLine - 40.0, uSnowLine + 30.0, vWP.y), uSnow * smoothstep(300.0, 420.0, vWP.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.89, 0.95), snowy * smoothstep(0.35, 0.75, N.y));
  diffuseColor.rgb *= 1.0 - uWet * 0.3;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(0.86, 0.35, uWet);`);
  });
  return mat;
}
