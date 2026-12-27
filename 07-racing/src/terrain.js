// Streamed terrain. The land is cut into 128 m chunks, each built at one of
// four levels of detail on demand, a few rows per frame so nothing hitches.
// A coarse backdrop mesh covers everything out to the horizon and sinks out
// of the way wherever detailed chunks exist. Both come from heightAt().
import * as THREE from 'three';
import { heightAt, baseHeight, biomeCoord, world } from './world.js';
import { track, ROAD_HALF, SHOULDER } from './track.js';
import { atmo, patchMaterial } from './atmo.js';
import { clamp, smoothstep, noise2, fbm2 } from './util.js';

export const CHUNK = 128;
const LOD_SEGS = [64, 32, 16, 8];

// ---- colour of the land -------------------------------------------------------
const lin = (hex) => new THREE.Color(hex);
const PAL = {
  sand: lin('#d7a067'), sandDark: lin('#b7804e'), sandLight: lin('#e8bd86'),
  rockRed: lin('#9a4b33'), rockOrange: lin('#b5744c'), rockCream: lin('#d8bc9a'), rockDark: lin('#5e3426'),
  moss: lin('#587a3e'), forest: lin('#3f5634'), earth: lin('#5a4834'), needles: lin('#6a5638'),
  gravel: lin('#7d7770'), scree: lin('#65605a'), rockGrey: lin('#6d6964'),
  snow: lin('#e6edf5'), snowShadow: lin('#b7c6dc'),
  verge: lin('#7a6a55'),
};
const cA = new THREE.Color(), cB = new THREE.Color(), cOut = new THREE.Color();
let landRock = 0; // how much bare rock the last landColor() call found

// Writes the colour for a land point into out (linear RGB).
export function landColor(x, z, h, ny, roadW, ad, out) {
  const b = baseHeight(x, z);
  const bc = biomeCoord(b);
  const n1 = noise2(x * 0.013, z * 0.013), n2 = noise2(x * 0.06, z * 0.06);
  const slope = 1 - ny; // 0 flat, ~0.3 at 45 degrees
  // desert floor
  cA.copy(PAL.sand).lerp(PAL.sandLight, clamp(0.5 + n1 * 0.6, 0, 1)).lerp(PAL.sandDark, clamp(0.4 - n2 * 0.6, 0, 1) * 0.5);
  // canyon rock: banded strata
  const band = Math.sin(h * 0.55 + n1 * 3.0) * 0.5 + 0.5;
  cB.copy(PAL.rockRed).lerp(PAL.rockOrange, band).lerp(PAL.rockCream, smoothstep(0.75, 0.95, band) * 0.6);
  const rockiness = smoothstep(0.06, 0.25, slope);
  const desertRock = smoothstep(0.35, 1.0, bc) * (1 - smoothstep(1.6, 2.2, bc));
  cA.lerp(cB, clamp(rockiness * 0.9 + desertRock * 0.35 + (bc > 0.5 && bc < 1.6 ? smoothstep(0.03, 0.12, slope) * 0.5 : 0), 0, 1));
  // forest floor
  if (bc > 1.3) {
    cB.copy(PAL.forest).lerp(PAL.moss, clamp(0.5 + n1 * 0.7, 0, 1)).lerp(PAL.needles, clamp(n2 * 0.8, 0, 0.6));
    cB.lerp(PAL.rockGrey, rockiness * 0.8);
    cA.lerp(cB, smoothstep(1.3, 1.9, bc));
  }
  // high scree
  if (bc > 2.5) {
    cB.copy(PAL.scree).lerp(PAL.gravel, clamp(0.5 + n2, 0, 1)).lerp(PAL.forest, clamp(0.3 - n1, 0, 0.5));
    cA.lerp(cB, smoothstep(2.5, 3.2, bc));
  }
  // snow by altitude, sliding off steep faces
  const snowAmt = smoothstep(atmo.u.uSnowLine.value - 30 + n1 * 40, atmo.u.uSnowLine.value + 40, h) * (1 - smoothstep(0.25, 0.45, slope));
  cA.lerp(PAL.snow, snowAmt);
  landRock = clamp(rockiness * 1.2 + desertRock * 0.5, 0, 1) * (1 - snowAmt * 0.8);
  // verge next to the road: churned and dusty
  if (roadW > 0) cA.lerp(PAL.verge, roadW * 0.25 * (1 - snowAmt));
  out.copy(cA);
  return out;
}

// ---- material ---------------------------------------------------------------------
export function makeTerrainMaterial(noiseTex) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  patchMaterial(mat, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
varying vec3 vWNrm;
uniform sampler2D uNoise;
uniform float uWet, uSnow, uSnowLine, uTime;
uniform vec3 uHeadPos, uHeadDir;
uniform float uHeadOn;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vWPos.xz;
  float d1 = texture2D(uNoise, p * 0.021).g;
  float d2 = texture2D(uNoise, p * 0.11).b;
  float d3 = texture2D(uNoise, p * 0.37).a;
  float detail = 0.82 + 0.25 * d1 + 0.18 * d2 - 0.12 * d3;
  diffuseColor.rgb *= detail;
#ifdef USE_COLOR_ALPHA
  // bare rock: strata bands and vertical cracks, sharp at any distance
  float rock = vColor.a;
  diffuseColor.a = 1.0;
  if (rock > 0.01) {
    float yy = vWPos.y + texture2D(uNoise, vWPos.xz * 0.004).r * 22.0;
    float band = sin(yy * 0.85) * 0.5 + 0.5;
    float band2 = sin(yy * 2.9 + 1.3) * 0.5 + 0.5;
    float cr = texture2D(uNoise, vec2((vWPos.x + vWPos.z) * 0.07, vWPos.y * 0.012)).b;
    float ledge = smoothstep(0.75, 0.95, fract(yy * 0.105));
    float k = 0.72 + 0.34 * band + 0.12 * band2 - 0.38 * smoothstep(0.58, 0.8, cr) - 0.3 * ledge * (1.0 - vWNrm.y);
    // dark streaks of desert varnish run down the steep faces
    float vs = texture2D(uNoise, vec2((vWPos.x - vWPos.z) * 0.035, vWPos.y * 0.0035)).g;
    k *= 1.0 - 0.4 * smoothstep(0.52, 0.78, vs) * smoothstep(0.85, 0.4, vWNrm.y);
    diffuseColor.rgb *= mix(1.0, k, rock);
    // pale bands of softer stone
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.5, 0.38), rock * 0.3 * smoothstep(0.82, 0.98, band));
  }
#endif
  // rain darkens the ground
  diffuseColor.rgb *= 1.0 - uWet * 0.35 * smoothstep(0.6, 0.9, vWNrm.y);
  // fresh snow settles on flat ground as the storm builds
  float fresh = uSnow * smoothstep(0.75, 0.95, vWNrm.y) * smoothstep(300.0, 420.0, vWPos.y) * (0.6 + 0.4 * d1);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.97), clamp(fresh, 0.0, 1.0));
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.45, uWet * smoothstep(0.7, 0.95, vWNrm.y) * 0.8);`);
  });
  return mat;
}

// ---- chunk building ---------------------------------------------------------------
const indexCache = [];
function indexFor(lod) {
  if (indexCache[lod]) return indexCache[lod];
  const n = LOD_SEGS[lod];
  const vpr = n + 1;
  const idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * vpr + i, b = a + 1, c = a + vpr, d = c + 1;
    // alternate the diagonal for a less regular look
    if ((i + j) & 1) { idx.push(a, c, b, b, c, d); } else { idx.push(a, c, d, a, d, b); }
  }
  // skirts: ring of extra vertices after the grid, one per edge vertex
  const base = vpr * vpr;
  const edge = [];
  for (let i = 0; i < n; i++) edge.push(i); // top row (j=0)
  for (let j = 0; j < n; j++) edge.push(j * vpr + n); // right column
  for (let i = n; i > 0; i--) edge.push(n * vpr + i); // bottom row
  for (let j = n; j > 0; j--) edge.push(j * vpr); // left column
  const E = edge.length;
  for (let k = 0; k < E; k++) {
    const a = edge[k], b = edge[(k + 1) % E];
    const sa = base + k, sb = base + ((k + 1) % E);
    idx.push(a, sa, b, b, sa, sb);
  }
  const attr = new THREE.BufferAttribute(new (vpr * vpr + E > 65535 ? Uint32Array : Uint16Array)(idx), 1);
  indexCache[lod] = { attr, edge };
  return indexCache[lod];
}

// A resumable job that fills one chunk at one LOD.
class ChunkJob {
  constructor(chunk, lod) {
    this.chunk = chunk; this.lod = lod;
    const n = LOD_SEGS[lod];
    this.n = n;
    this.step = CHUNK / n;
    const vpr = n + 1;
    const vb = n + 3; // with a one vertex border for normals
    this.h = new Float32Array(vb * vb);
    this.rw = new Float32Array(vb * vb);
    this.ad = new Float32Array(vb * vb);
    this.row = 0;
    this.phase = 0;
    this.vpr = vpr; this.vb = vb;
    this.done = false;
    this.mesh = null;
  }
  run(deadline) {
    const { n, vb, step } = this;
    const x0 = this.chunk.cx * CHUNK, z0 = this.chunk.cz * CHUNK;
    const o = { s: 0, d: 0, roadW: 0 };
    while (this.phase === 0 && this.row < vb) {
      const j = this.row;
      const z = z0 + (j - 1) * step;
      for (let i = 0; i < vb; i++) {
        const x = x0 + (i - 1) * step;
        const h = heightAt(x, z, o);
        const k = j * vb + i;
        this.h[k] = h; this.rw[k] = o.roadW; this.ad[k] = Math.abs(o.d);
      }
      this.row++;
      if (performance.now() > deadline) return false;
    }
    if (this.phase === 0) { this.phase = 1; this.row = 0; }
    // build the geometry in one go (cheap compared to the heights)
    const vpr = this.vpr;
    const { edge, attr } = indexFor(this.lod);
    const nv = vpr * vpr + edge.length;
    const pos = new Float32Array(nv * 3);
    const nrm = new Int8Array(nv * 3);
    const col = new Uint8Array(nv * 4);
    let ymin = Infinity, ymax = -Infinity;
    for (let j = 0; j < vpr; j++) {
      for (let i = 0; i < vpr; i++) {
        const k = (j + 1) * vb + (i + 1);
        const h = this.h[k];
        const x = x0 + i * step, z = z0 + j * step;
        const hl = this.h[k - 1], hr = this.h[k + 1], hu = this.h[k - vb], hd = this.h[k + vb];
        let nx = (hl - hr) / (2 * step), nz = (hu - hd) / (2 * step), ny = 1;
        const l = Math.hypot(nx, ny, nz);
        nx /= l; ny /= l; nz /= l;
        const v = j * vpr + i;
        pos[v * 3] = i * step; pos[v * 3 + 1] = h; pos[v * 3 + 2] = j * step;
        nrm[v * 3] = nx * 127; nrm[v * 3 + 1] = ny * 127; nrm[v * 3 + 2] = nz * 127;
        landColor(x, z, h, ny, this.rw[k], this.ad[k], cOut);
        col[v * 4] = Math.min(255, Math.sqrt(cOut.r) * 255);
        col[v * 4 + 1] = Math.min(255, Math.sqrt(cOut.g) * 255);
        col[v * 4 + 2] = Math.min(255, Math.sqrt(cOut.b) * 255);
        col[v * 4 + 3] = landRock * 255;
        if (h < ymin) ymin = h; if (h > ymax) ymax = h;
      }
    }
    // skirts hang below the edge to hide cracks between levels of detail
    const base = vpr * vpr;
    const drop = step * 0.9 + 1.5;
    for (let k = 0; k < edge.length; k++) {
      const v = edge[k], w = base + k;
      pos[w * 3] = pos[v * 3]; pos[w * 3 + 1] = pos[v * 3 + 1] - drop; pos[w * 3 + 2] = pos[v * 3 + 2];
      nrm[w * 3] = nrm[v * 3]; nrm[w * 3 + 1] = nrm[v * 3 + 1]; nrm[w * 3 + 2] = nrm[v * 3 + 2];
      col[w * 4] = col[v * 4]; col[w * 4 + 1] = col[v * 4 + 1]; col[w * 4 + 2] = col[v * 4 + 2]; col[w * 4 + 3] = col[v * 4 + 3];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    geo.setIndex(attr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, (ymin + ymax) / 2, CHUNK / 2), Math.hypot(CHUNK / 2, CHUNK / 2, (ymax - ymin) / 2 + drop));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, ymin - drop, 0), new THREE.Vector3(CHUNK, ymax, CHUNK));
    this.geo = geo;
    this.done = true;
    void n;
    return true;
  }
}

// Vertex colours are stored as sqrt(linear) for precision; undo in the shader.
function fixColorDecode(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev(shader, r);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= diffuseColor.rgb;');
  };
}

export class Terrain {
  constructor(scene, noiseTex, quality) {
    this.scene = scene;
    this.q = quality;
    this.mat = makeTerrainMaterial(noiseTex);
    fixColorDecode(this.mat);
    this.chunks = new Map();
    this.jobs = [];
    this.lodDist = quality.phone ? [150, 330, 560, 800] : [210, 440, 760, 1120];
    this.radius = this.lodDist[3];
    this.group = new THREE.Group();
    scene.add(this.group);
    this.backdrop = this.makeBackdrop(noiseTex);
    scene.add(this.backdrop);
    this.genMs = 0;
  }

  key(cx, cz) { return (cx + 2048) * 4096 + (cz + 2048); }

  wantLod(d) {
    const L = this.lodDist;
    return d < L[0] ? 0 : d < L[1] ? 1 : d < L[2] ? 2 : d < L[3] + CHUNK * 0.75 ? 3 : -1;
  }

  // Decide what each chunk should be and queue work. focus points: camera
  // now and where it will be a few seconds from now.
  update(cam, ahead, budgetMs, sync = false) {
    const t0 = performance.now();
    const R = this.radius + CHUNK;
    const minx = Math.floor((Math.min(cam.x, ahead.x) - R) / CHUNK), maxx = Math.floor((Math.max(cam.x, ahead.x) + R) / CHUNK);
    const minz = Math.floor((Math.min(cam.z, ahead.z) - R) / CHUNK), maxz = Math.floor((Math.max(cam.z, ahead.z) + R) / CHUNK);
    for (const c of this.chunks.values()) c.seen = false;
    const want = [];
    for (let cz = minz; cz <= maxz; cz++) {
      for (let cx = minx; cx <= maxx; cx++) {
        const mx = (cx + 0.5) * CHUNK, mz = (cz + 0.5) * CHUNK;
        const dNow = Math.max(0, Math.hypot(mx - cam.x, mz - cam.z) - CHUNK * 0.5);
        const dAhead = Math.max(0, Math.hypot(mx - ahead.x, mz - ahead.z) - CHUNK * 0.5);
        const lodNow = this.wantLod(dNow);
        const lodAhead = this.wantLod(dAhead);
        if (lodNow < 0 && lodAhead < 0) continue;
        const k = this.key(cx, cz);
        let c = this.chunks.get(k);
        if (!c) {
          c = { cx, cz, k, meshes: [null, null, null, null], shown: -1, job: null, seen: true };
          this.chunks.set(k, c);
        }
        c.seen = true;
        c.want = lodNow;
        c.dist = dNow;
        // what to build: the level we need now, and the one we will need soon
        if (lodNow >= 0 && !c.meshes[lodNow]) want.push({ c, lod: lodNow, pri: dNow * 0.5 });
        if (lodAhead >= 0 && !c.meshes[lodAhead] && lodAhead !== lodNow) want.push({ c, lod: lodAhead, pri: dAhead + 300 });
      }
    }
    // drop chunks far away
    for (const [k, c] of this.chunks) {
      if (!c.seen) {
        for (const m of c.meshes) if (m) { this.group.remove(m); m.geometry.dispose(); }
        this.chunks.delete(k);
      }
    }
    // keep the job list sorted by priority
    want.sort((a, b) => a.pri - b.pri);
    // cancel jobs no longer wanted
    this.jobs = this.jobs.filter((j) => this.chunks.get(j.chunk.k) === j.chunk);
    for (const w of want) {
      if (!this.jobs.some((j) => j.chunk === w.c && j.lod === w.lod)) {
        if (this.jobs.length < 24) this.jobs.push(Object.assign(new ChunkJob(w.c, w.lod), { pri: w.pri }));
      } else {
        const j = this.jobs.find((jj) => jj.chunk === w.c && jj.lod === w.lod);
        j.pri = w.pri;
      }
    }
    this.jobs.sort((a, b) => a.pri - b.pri);
    // run jobs within the time budget (or all of them when asked to be exact)
    const deadline = sync ? Infinity : t0 + budgetMs;
    while (this.jobs.length) {
      const j = this.jobs[0];
      if (!sync && performance.now() > deadline) break;
      if (j.run(sync ? Infinity : deadline)) {
        this.jobs.shift();
        const mesh = new THREE.Mesh(j.geo, this.mat);
        mesh.position.set(j.chunk.cx * CHUNK, 0, j.chunk.cz * CHUNK);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.visible = false;
        j.chunk.meshes[j.lod] = mesh;
        this.group.add(mesh);
      } else break;
    }
    // choose what each chunk shows: the wanted level, else the nearest built
    for (const c of this.chunks.values()) {
      let show = -1;
      if (c.want >= 0) {
        if (c.meshes[c.want]) show = c.want;
        else {
          for (let d = 1; d < 4 && show < 0; d++) {
            if (c.want + d < 4 && c.meshes[c.want + d]) show = c.want + d;
            else if (c.want - d >= 0 && c.meshes[c.want - d]) show = c.want - d;
          }
        }
      }
      for (let l = 0; l < 4; l++) if (c.meshes[l]) c.meshes[l].visible = l === show;
      // free detail we no longer need
      for (let l = 0; l < 4; l++) {
        if (c.meshes[l] && l !== show && Math.abs(l - c.want) > 1) {
          this.group.remove(c.meshes[l]); c.meshes[l].geometry.dispose(); c.meshes[l] = null;
        }
      }
    }
    this.genMs = performance.now() - t0;
    // the backdrop sinks where detail exists
    this.backdrop.material.userData.center.value.set(cam.x, cam.z);
    return want.length;
  }

  pending() { return this.jobs.length; }

  makeBackdrop(noiseTex) {
    // bounds: the road's box plus a wide margin
    let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
    for (let i = 0; i < track.N; i += 10) {
      minx = Math.min(minx, track.X[i]); maxx = Math.max(maxx, track.X[i]);
      minz = Math.min(minz, track.Z[i]); maxz = Math.max(maxz, track.Z[i]);
    }
    const m = 5200;
    minx -= m; maxx += m; minz -= m; maxz += m;
    const step = this.q.phone ? 110 : 85;
    const nx = Math.ceil((maxx - minx) / step), nz = Math.ceil((maxz - minz) / step);
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const col = new Uint8Array((nx + 1) * (nz + 1) * 3);
    const hs = new Float32Array((nx + 1) * (nz + 1));
    const o = { s: 0, d: 0, roadW: 0 };
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = minx + i * step, z = minz + j * step;
      hs[j * (nx + 1) + i] = heightAt(x, z, o);
    }
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const x = minx + i * step, z = minz + j * step;
      const h = hs[k];
      const hl = hs[j * (nx + 1) + Math.max(0, i - 1)], hr = hs[j * (nx + 1) + Math.min(nx, i + 1)];
      const hu = hs[Math.max(0, j - 1) * (nx + 1) + i], hd = hs[Math.min(nz, j + 1) * (nx + 1) + i];
      const ny = 1 / Math.hypot((hl - hr) / (2 * step), 1, (hu - hd) / (2 * step));
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
      landColor(x, z, h, ny, 0, 99, cOut);
      // a faint scar where the road runs, so the switchbacks read from far away
      heightAt(x, z, o);
      if (Math.abs(o.d) < 40) cOut.lerp(PAL.verge, 0.35 * (1 - Math.abs(o.d) / 40));
      col[k * 3] = Math.sqrt(cOut.r) * 255; col[k * 3 + 1] = Math.sqrt(cOut.g) * 255; col[k * 3 + 2] = Math.sqrt(cOut.b) * 255;
    }
    const idx = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const center = { value: new THREE.Vector2() };
    mat.userData.center = center;
    const inner = this.lodDist[3] - CHUNK * 1.2;
    patchMaterial(mat, (shader) => {
      shader.uniforms.uCenter = center;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uCenter;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float dc = distance(transformed.xz, uCenter);
  transformed.y -= 4.0 + 60.0 * (1.0 - smoothstep(${(inner - 160).toFixed(1)}, ${inner.toFixed(1)}, dc));
}`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= diffuseColor.rgb;');
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    return mesh;
  }
}
