// Plants made in Blender (blender/flora.py): a foliage atlas rendered from
// needle, leaf and blade models, and the meshes that use it (a pine at three
// levels of detail, saguaros, scrub, ferns, grass). Unpacked here into
// textures, geometries and the materials that draw them.
import * as THREE from 'three';
import { FLORA_ATLAS_SIZE, FLORA_MESHES, FLORA_ATLAS, FLORA_MESH_DATA } from './gen/flora.js';
import { atmo, patchMaterial } from './atmo.js';

async function inflate(b64) {
  const s = atob(b64);
  const bin = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function undelta(src, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let v = 0;
    const r = y * w;
    for (let x = 0; x < w; x++) { v = (v + src[r + x]) & 255; out[r + x] = v; }
  }
  return out;
}

// Mip levels that keep the same share of texels above the alpha test, so
// trees do not thin out into nothing in the distance.
function coverageMips(rgba, w, h, nrm) {
  const levels = [{ data: rgba, width: w, height: h }];
  const nlevels = [{ data: nrm, width: w, height: h }];
  const cov0 = coverage(rgba, 1);
  let src = rgba, nsrc = nrm, sw = w, sh = h;
  while (sw > 1 || sh > 1) {
    const dw = Math.max(1, sw >> 1), dh = Math.max(1, sh >> 1);
    const dst = new Uint8Array(dw * dh * 4), ndst = new Uint8Array(dw * dh * 4);
    const af = new Float32Array(dw * dh);
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0, nr = 0, ng = 0, nb = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const sx = Math.min(sw - 1, x * 2 + i), sy = Math.min(sh - 1, y * 2 + j);
        const o = (sy * sw + sx) * 4;
        const al = src[o + 3] + 1;
        r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; a += al;
        nr += nsrc[o]; ng += nsrc[o + 1]; nb += nsrc[o + 2];
      }
      const o = (y * dw + x) * 4;
      dst[o] = r / a; dst[o + 1] = g / a; dst[o + 2] = b / a;
      af[y * dw + x] = a / 4 - 1;
      ndst[o] = nr / 4; ndst[o + 1] = ng / 4; ndst[o + 2] = nb / 4; ndst[o + 3] = 255;
    }
    // find the alpha scale that keeps the coverage
    let lo = 0.5, hi = 4;
    for (let it = 0; it < 12; it++) {
      const m = (lo + hi) / 2;
      let c = 0;
      for (let k = 0; k < af.length; k++) if (af[k] * m > 127.5) c++;
      if (c / af.length < cov0) lo = m; else hi = m;
    }
    const sc = (lo + hi) / 2;
    for (let k = 0; k < af.length; k++) dst[k * 4 + 3] = Math.min(255, af[k] * sc);
    levels.push({ data: dst, width: dw, height: dh });
    nlevels.push({ data: ndst, width: dw, height: dh });
    src = dst; nsrc = ndst; sw = dw; sh = dh;
  }
  return [levels, nlevels];
}
function coverage(rgba) {
  let c = 0;
  const n = rgba.length / 4;
  for (let k = 0; k < n; k++) if (rgba[k * 4 + 3] > 127) c++;
  return c / n;
}

export const flora = { color: null, normal: null, geo: {} };

export async function loadFlora(renderer) {
  const [W, H] = FLORA_ATLAS_SIZE;
  const raw = await inflate(FLORA_ATLAS);
  const N = W * H;
  const planes = [];
  for (let k = 0; k < 6; k++) planes.push(undelta(raw.subarray(k * N, (k + 1) * N), W, H));
  const rgba = new Uint8Array(N * 4), nrm = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    rgba[i * 4] = planes[0][i]; rgba[i * 4 + 1] = planes[1][i]; rgba[i * 4 + 2] = planes[2][i]; rgba[i * 4 + 3] = planes[3][i];
    const nx = planes[4][i] / 127.5 - 1, ny = planes[5][i] / 127.5 - 1;
    nrm[i * 4] = planes[4][i]; nrm[i * 4 + 1] = planes[5][i];
    nrm[i * 4 + 2] = (Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) * 0.5 + 0.5) * 255;
    nrm[i * 4 + 3] = 255;
  }
  const [cl, nl] = coverageMips(rgba, W, H, nrm);
  const mk = (levels, srgb) => {
    const t = new THREE.DataTexture(levels[0].data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.mipmaps = levels;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  flora.color = mk(cl, true);
  flora.normal = mk(nl, false);
  // meshes
  const m = await inflate(FLORA_MESH_DATA);
  let off = 0;
  const take = (bytes) => { const b = m.slice(off, off + bytes); off += bytes; return b.buffer; };
  for (const meta of FLORA_MESHES) {
    const nv = meta.verts, nt = meta.tris;
    const q = new Uint16Array(take(nv * 6));
    const n8 = new Int8Array(take(nv * 3));
    const uvh = new Uint16Array(take(nv * 4));
    const c8 = new Uint8Array(take(nv * 2));
    const idx = new Uint16Array(take(nt * 6));
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = meta.lo[k] + (q[i * 3 + k] / 65535) * meta.span[k];
    const uv = new Float32Array(nv * 2);
    for (let i = 0; i < nv * 2; i++) uv[i] = THREE.DataUtils.fromHalfFloat(uvh[i]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n8, 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aShade', new THREE.BufferAttribute(c8, 2, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    flora.geo[meta.name] = g;
  }
  flora.geo.tuft = tuftGeo(flora.geo.grass);
  return flora;
}

// A grass clump that is not three flat crossed cards: five blades of the grass card stand round a small ring,
// each leaning out and curving over as real tussocks do, so the clump has a body from any side.
function tuftGeo(src) {
  const uvA = src.attributes.uv.array;
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let i = 0; i < uvA.length; i += 2) { u0 = Math.min(u0, uvA[i]); u1 = Math.max(u1, uvA[i]); v0 = Math.min(v0, uvA[i + 1]); v1 = Math.max(v1, uvA[i + 1]); }
  const P = [], N = [], UV = [], SH = [], I = [];
  const H = 0.8, W = 0.62, K = 5;
  for (let k = 0; k < K; k++) {
    const a = (k / K) * Math.PI * 2 + 0.37 * Math.sin(k * 2.3);
    const ox = Math.cos(a), oz = Math.sin(a), tx = -oz, tz = ox;
    const lean = 0.34 + 0.12 * Math.sin(k * 1.7), r0 = 0.06, hk = H * (0.85 + 0.15 * Math.cos(k * 2.9));
    const base = P.length / 3;
    for (let r = 0; r < 3; r++) {
      const v = r / 2;
      const out = r0 + lean * hk * Math.pow(v, 1.6);
      const y = hk * v * (1 - 0.12 * v * v);
      // normal: up and out, more out toward the bent tip
      let nx = ox * (0.35 + 0.5 * v), ny = 1, nz = oz * (0.35 + 0.5 * v);
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      for (let c = 0; c < 2; c++) {
        const u = c;
        const w = W * (1 - 0.25 * v);
        P.push(ox * out + tx * (u - 0.5) * w, y, oz * out + tz * (u - 0.5) * w);
        N.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127));
        UV.push(u0 + (u1 - u0) * u, v0 + (v1 - v0) * v);
        SH.push(Math.round((0.3 + 0.7 * v) * 255), 255);
      }
    }
    for (let r = 0; r < 2; r++) {
      const q = base + r * 2;
      I.push(q, q + 1, q + 3, q, q + 3, q + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(N), 3, true));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('aShade', new THREE.BufferAttribute(new Uint8Array(SH), 2, true));
  g.setIndex(I);
  g.computeBoundingSphere();
  return g;
}

// Shared vertex work for every plant: sway in the wind, level of detail
// cross fades by a per instance distance, snow and wet.
const PLANT_COMMON_V = /* glsl */ `
attribute vec2 aShade;
uniform float uTime, uWind, uSway;
uniform vec2 uBend; // the plant's height and how far its top moves in the wind (m)
uniform vec3 uCamPos;
uniform vec4 uLod; // fade in from x to y, fade out from z to w (metres)
varying vec2 vShade;
varying vec2 vLod;
varying vec3 vWP;
varying vec3 vWN;
varying vec2 vUv2;`;

const PLANT_COMMON_F = /* glsl */ `
varying vec2 vShade;
varying vec2 vLod;
varying vec3 vWP;
varying vec3 vWN;
varying vec2 vUv2;
uniform float uSnow, uSnowLine, uWet, uKind;
uniform sampler2D uNoise;
uniform vec3 uKeyDir, uKeyCol;
float ditherHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`;

export function makePlantMaterial(opts) {
  const { atlas = true, a2c = false, sway = 0, kind = 0, lod = [-2, -1, 1e5, 1e5 + 1], bend = [12, 0.3 * sway] } = opts;
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.85, metalness: 0,
    map: atlas ? flora.color : null,
    normalMap: atlas ? flora.normal : null,
    alphaTest: atlas ? 0.5 : 0,
    side: atlas ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (atlas) mat.normalScale = new THREE.Vector2(1, 1);
  mat.alphaToCoverage = !!(atlas && a2c);
  const lodU = { value: new THREE.Vector4(...lod) };
  mat.userData.lod = lodU;
  patchMaterial(mat, (shader) => {
    shader.uniforms.uLod = lodU;
    shader.uniforms.uSway = { value: sway };
    shader.uniforms.uBend = { value: new THREE.Vector2(bend[0], bend[1]) };
    shader.uniforms.uKind = { value: kind };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + PLANT_COMMON_V)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float h = max(position.y, 0.0);
  // wind: gusts roll across the land as waves, bending each plant over from its root (in world metres, so a
  // whole field leans the same way whatever each instance's own turn)
  float gust = 0.55 + 0.45 * sin(dot(ip.xz, vec2(0.061, 0.037)) - uTime * 1.6) * (0.7 + 0.3 * sin(dot(ip.xz, vec2(-0.017, 0.043)) + uTime * 0.53));
  float hb = clamp(h / uBend.x, 0.0, 1.3);
  float bend = uBend.y * (0.35 + 0.65 * uWind) * hb * hb * (gust + 0.12 * sin(uTime * 5.3 + ip.x * 1.7 + ip.z));
  vec2 wd = vec2(0.82, 0.57) * bend;
  vec3 c0 = vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]);
  vec3 c2 = vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]);
  transformed.x += (wd.x * c0.x + wd.y * c0.z) / max(dot(c0, c0), 1e-4);
  transformed.z += (wd.x * c2.x + wd.y * c2.z) / max(dot(c2, c2), 1e-4);
  transformed.y -= bend * bend * hb * 0.35 / max(uBend.x, 0.5);
  // branch tips flutter more than the trunk sways
  float tip = aShade.x * uSway * 0.03 * (0.4 + uWind);
  transformed.x += sin(uTime * 4.1 + position.y * 2.0 + ip.x) * tip;
  transformed.z += cos(uTime * 3.7 + position.x * 2.0 + ip.z) * tip;
  float dc = distance(ip.xz, uCamPos.xz);
  vLod = vec2(smoothstep(uLod.x, uLod.y, dc), smoothstep(uLod.z, uLod.w, dc));
  vShade = aShade;
  vUv2 = uv;
}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PLANT_COMMON_F)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  float hd = ditherHash(floor(gl_FragCoord.xy));
  if (hd >= vLod.x || hd < vLod.y) discard;
}`)
      .replace('#include <map_fragment>', `
bool bark = vShade.y < 0.5;
#ifdef USE_MAP
  if (!bark) {
    vec4 tc = texture2D(map, vMapUv);
    diffuseColor *= tc;
    ${a2c ? 'diffuseColor.a = (diffuseColor.a - 0.5) / max(fwidth(diffuseColor.a), 0.0001) + 0.5; // crisp coverage edges' : ''}
  }
#endif
if (bark) {
  // bark: ridged and furrowed, darker low on the trunk
  float fur = texture2D(uNoise, vec2(vUv2.x * 4.0, vUv2.y * 0.09)).r;
  float fl = texture2D(uNoise, vec2(vUv2.x * 11.0, vUv2.y * 0.35)).g;
  diffuseColor.rgb = vec3(0.075, 0.05, 0.035) * (0.55 + 0.6 * smoothstep(0.3, 0.7, fur) + 0.25 * fl);
  diffuseColor.a = 1.0;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // the shade baked into the mesh: dark inside the crown, bright at the tips
  diffuseColor.rgb *= mix(0.35, 1.0, vShade.x);
  float snowy = max(smoothstep(uSnowLine - 40.0, uSnowLine + 30.0, vWP.y), uSnow * smoothstep(300.0, 420.0, vWP.y));
  float cover = snowy * smoothstep(0.1, 0.55, vWN.y) * (0.6 + 0.4 * vShade.x);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.89, 0.95), cover * 0.85);
  diffuseColor.rgb *= 1.0 - uWet * 0.15;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = bark ? 0.95 : mix(0.75, 0.45, uWet);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // light through the needles and leaves when the sun or moon is behind them
  vec3 V = normalize(cameraPosition - vWP);
  float back = pow(max(dot(-V, uKeyDir), 0.0), 3.0);
  totalEmissiveRadiance += diffuseColor.rgb * uKeyCol * back * (bark ? 0.0 : 0.35) * vShade.x;
}`);
  });
  return mat;
}

// The saguaro: ribs from the mesh, a waxy skin, rows of pale areoles on each rib.
export function makeCactusMaterial(lod) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
  const lodU = { value: new THREE.Vector4(...lod) };
  mat.userData.lod = lodU;
  patchMaterial(mat, (shader) => {
    shader.uniforms.uLod = lodU;
    shader.uniforms.uSway = { value: 0 };
    shader.uniforms.uKind = { value: 2 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + PLANT_COMMON_V)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float dc = distance(ip.xz, uCamPos.xz);
  vLod = vec2(smoothstep(uLod.x, uLod.y, dc), smoothstep(uLod.z, uLod.w, dc));
  vShade = aShade;
  vUv2 = uv;
}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PLANT_COMMON_F)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  float hd = ditherHash(floor(gl_FragCoord.xy));
  if (hd >= vLod.x || hd < vLod.y) discard;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float groove = 1.0 - vShade.x; // 0 on a rib crest, ~0.4 in a groove
  vec3 skin = vec3(0.085, 0.16, 0.06) * (0.7 + 0.3 * vShade.x);
  float streak = texture2D(uNoise, vec2(vUv2.x * 6.0, vUv2.y * 0.15)).r;
  skin *= 0.8 + 0.35 * streak;
  // old skin goes grey brown near the ground
  skin = mix(skin, vec3(0.12, 0.1, 0.07), smoothstep(1.2, 0.0, vUv2.y) * 0.7);
  // areoles: pale spine clusters along every crest
  float a = fract(vUv2.x * 12.0 + 0.5) - 0.5;
  float b = fract(vUv2.y * 22.0) - 0.5;
  float ar = smoothstep(0.12, 0.04, length(vec2(a * 1.6, b * 0.7))) * smoothstep(0.25, 0.0, groove);
  skin = mix(skin, vec3(0.45, 0.4, 0.3), ar * 0.75);
  diffuseColor.rgb *= skin;
}`);
  });
  return mat;
}
