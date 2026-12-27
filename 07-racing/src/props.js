// Trees, cacti, boulders and scrub. Positions come from the same field the
// physics collides with. Drawn as a few instanced meshes refilled as you
// move; distant ones fade in through a dither so nothing pops.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propInCell, PROP_CELL, heightAt, baseHeight, biomeCoord, world } from './world.js';
import { nearestRoad, track } from './track.js';
import { atmo, patchMaterial } from './atmo.js';
import { hash2, rng, noise2, clamp, smoothstep } from './util.js';
import { CHUNK } from './terrain.js';

function vcol(g, fn) {
  if (g.index) g = g.toNonIndexed();
  const p = g.attributes.position;
  const a = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), c);
    a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}

function pineGeo(hi) {
  const parts = [];
  const r = rng(5);
  const trunk = new THREE.CylinderGeometry(0.1, 0.2, 3.2, hi ? 6 : 4);
  trunk.translate(0, 1.6, 0);
  parts.push(vcol(trunk, (x, y, z, c) => c.set('#3d2a1c')));
  const tiers = hi ? 5 : 2;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const rad = (hi ? 2.3 : 2.4) * (1 - f * 0.78);
    const h = (hi ? 3.3 : 6.5) * (1 - f * 0.35);
    const y0 = 2.0 + f * 8.0;
    const cone = new THREE.ConeGeometry(rad, h, hi ? 8 : 5, 1, true);
    // droop the rim and jitter it
    const p = cone.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) < 0) {
        p.setY(i, p.getY(i) - 0.35 - r() * 0.5);
        p.setX(i, p.getX(i) * (0.85 + r() * 0.3));
        p.setZ(i, p.getZ(i) * (0.85 + r() * 0.3));
      }
    }
    cone.computeVertexNormals();
    cone.translate(0, y0 + h / 2, 0);
    parts.push(vcol(cone, (x, y, z, c) => {
      const rel = (y - y0) / h;
      c.set('#1c3324').lerp(new THREE.Color('#3f6a3c'), clamp(rel * 0.4 + (Math.hypot(x, z) / rad) * 0.5, 0, 1));
    }));
  }
  return mergeGeometries(parts);
}

function cactusGeo() {
  const parts = [];
  const col = (g) => vcol(g, (x, y, z, c) => c.set('#4f6b3a').lerp(new THREE.Color('#7f9a5a'), clamp(y / 6, 0, 1) * 0.4));
  const main = new THREE.CylinderGeometry(0.32, 0.38, 5.2, 8);
  main.translate(0, 2.6, 0);
  parts.push(col(main));
  const top = new THREE.SphereGeometry(0.32, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  top.translate(0, 5.2, 0);
  parts.push(col(top));
  for (const [sx, y0, h] of [[1, 2.1, 1.9], [-1, 2.8, 1.4]]) {
    const out = new THREE.CylinderGeometry(0.22, 0.22, 0.9, 7);
    out.rotateZ(Math.PI / 2); out.translate(sx * 0.7, y0, 0);
    parts.push(col(out));
    const up = new THREE.CylinderGeometry(0.22, 0.24, h, 7);
    up.translate(sx * 1.1, y0 + h / 2 - 0.1, 0);
    parts.push(col(up));
    const cap = new THREE.SphereGeometry(0.22, 7, 3, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.translate(sx * 1.1, y0 + h - 0.1, 0);
    parts.push(col(cap));
  }
  return mergeGeometries(parts);
}

function rockGeo() {
  const g = new THREE.IcosahedronGeometry(1.25, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.28 * noise2(x * 1.7 + z * 0.5, y * 1.9 - z) + 0.12 * noise2(x * 4 + 3, z * 4 - y);
    p.setXYZ(i, x * n * 1.1, Math.max(-0.4, y * n * 0.72), z * n);
  }
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return vcol(ng, (x, y, z, c) => c.setScalar(0.75 + 0.25 * clamp(y + 0.3, 0, 1)));
}

function shrubGeo() {
  const g = new THREE.IcosahedronGeometry(0.7, 0);
  const p = g.attributes.position;
  const r = rng(9);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.9 + r() * 0.4), Math.max(-0.1, p.getY(i)) * 0.7 + 0.25, p.getZ(i) * (0.9 + r() * 0.4));
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return vcol(ng, (x, y, z, c) => c.setScalar(0.7 + 0.35 * clamp(y, 0, 1)));
}

function makePropMaterial(fadeNear, fadeFar, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  patchMaterial(mat, (shader) => {
    shader.uniforms.uFade = { value: new THREE.Vector2(fadeNear, fadeFar) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime, uWind;
uniform vec3 uCamPos;
uniform vec2 uFade;
varying float vFade;
varying vec3 vWP;
varying float vWNy;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float sway = ${opts.sway ? '1.0' : '0.0'} * (0.06 + 0.1 * uWind) * pow(max(position.y, 0.0) / 10.0, 2.0);
  transformed.x += sin(uTime * 1.7 + ip.x * 0.13 + ip.z * 0.07) * sway;
  transformed.z += cos(uTime * 1.3 + ip.z * 0.11) * sway * 0.7;
  float dc = distance(ip.xz, uCamPos.xz);
  vFade = 1.0 - smoothstep(uFade.x, uFade.y, dc);
}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
vWNy = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vFade;
varying vec3 vWP;
varying float vWNy;
uniform float uSnow, uSnowLine, uWet;
float ditherHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vFade < 0.999 && ditherHash(floor(gl_FragCoord.xy)) > vFade) discard;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float snowy = max(smoothstep(uSnowLine - 40.0, uSnowLine + 30.0, vWP.y), uSnow * smoothstep(300.0, 420.0, vWP.y));
  float cover = snowy * smoothstep(0.15, 0.6, vWNy);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.92, 0.98), cover * 0.9);
  diffuseColor.rgb *= 1.0 - uWet * 0.2;
}`);
  });
  return mat;
}

const TINT = {
  redA: new THREE.Color('#bf7450'), redB: new THREE.Color('#dba077'), greyA: new THREE.Color('#8a857d'), greyB: new THREE.Color('#6f6b65'),
  scrubDesert: new THREE.Color('#7a7346'), scrubCanyon: new THREE.Color('#6a6a3a'), scrubForest: new THREE.Color('#2f4a2a'), scrubHigh: new THREE.Color('#4a5a44'),
};

// kinds: 0 pine near, 1 pine far, 2 cactus, 3 rock, 4 shrub
export class Props {
  constructor(scene, q) {
    this.q = q;
    this.near = q.phone ? 95 : 130;
    this.far = q.phone ? 420 : 620;
    this.shrubR = q.phone ? 110 : 170;
    const caps = q.phone ? [700, 2600, 260, 700, 1300] : [1100, 5200, 420, 1200, 2600];
    const geos = [pineGeo(true), pineGeo(false), cactusGeo(), rockGeo(), shrubGeo()];
    const mats = [
      makePropMaterial(this.far * 0.9, this.far, { sway: true }),
      makePropMaterial(this.far * 0.82, this.far, { sway: true }),
      makePropMaterial(this.far * 0.75, this.far * 0.9),
      makePropMaterial(this.far * 0.75, this.far * 0.9),
      makePropMaterial(this.shrubR * 0.75, this.shrubR),
    ];
    this.meshes = [];
    for (let k = 0; k < 5; k++) {
      const m = new THREE.InstancedMesh(geos[k], mats[k], caps[k]);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = k === 0 || k === 2 || k === 3;
      m.receiveShadow = k !== 1;
      if (k >= 3) {
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(caps[k] * 3), 3);
        m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      scene.add(m);
      this.meshes.push(m);
    }
    this.caps = caps;
    this.chunks = new Map();
    this.queue = [];
    this.lastX = 1e9; this.lastZ = 1e9; this.lastYaw = 1e9;
    this.mtx = new THREE.Matrix4();
    this.q4 = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.v = new THREE.Vector3();
    this.sc = new THREE.Vector3();
    this.col = new THREE.Color();
  }

  key(cx, cz) { return (cx + 2048) * 4096 + (cz + 2048); }

  // Build the list of props in one chunk (cheap enough to do one per frame).
  genChunk(cx, cz) {
    const out = [];
    const p = { x: 0, z: 0, r: 0, kind: 0, scale: 1, d: 0, rot: 0, bc: 0 };
    const c0 = Math.floor((cx * CHUNK) / PROP_CELL), c1 = Math.floor(((cx + 1) * CHUNK) / PROP_CELL);
    const r0 = Math.floor((cz * CHUNK) / PROP_CELL), r1 = Math.floor(((cz + 1) * CHUNK) / PROP_CELL);
    for (let gz = r0; gz < r1; gz++) for (let gx = c0; gx < c1; gx++) {
      if (!propInCell(gx, gz, p)) continue;
      const y = heightAt(p.x, p.z);
      out.push(p.kind, p.x, y, p.z, p.scale, p.rot, p.bc);
    }
    // decorative scrub on a finer grid (not solid)
    const SC = 6;
    const near = { s: 0, d: 0 };
    for (let gz = Math.floor((cz * CHUNK) / SC); gz < Math.floor(((cz + 1) * CHUNK) / SC); gz++) {
      for (let gx = Math.floor((cx * CHUNK) / SC); gx < Math.floor(((cx + 1) * CHUNK) / SC); gx++) {
        const h0 = hash2(gx * 3 + 1, gz * 7 + 5);
        const x = (gx + hash2(gx, gz + 31)) * SC, z = (gz + hash2(gx + 17, gz)) * SC;
        const bc = biomeCoord(baseHeight(x, z));
        const dens = bc < 0.8 ? 0.16 : bc < 1.6 ? 0.1 : bc < 3.0 ? 0.22 : 0.08;
        if (h0 > dens * (0.6 + 0.6 * noise2(x * 0.01, z * 0.01))) continue;
        if (nearestRoad(x, z, near) && Math.abs(near.d) < 6.6) continue;
        const y = heightAt(x, z);
        out.push(4, x, y, z, 0.6 + hash2(gx + 5, gz + 9) * 0.9, h0 * 40, bc);
      }
    }
    return new Float32Array(out);
  }

  // Refill instance buffers around the camera. Cheap; runs a few times a second.
  update(cam, yaw, budgetMs, force) {
    const t0 = performance.now();
    const R = this.far + CHUNK;
    const ccx = Math.floor(cam.x / CHUNK), ccz = Math.floor(cam.z / CHUNK);
    const rc = Math.ceil(R / CHUNK);
    // generate missing chunks, nearest first, within budget
    let built = 0;
    const missing = [];
    for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
      const cx = ccx + dx, cz = ccz + dz;
      const mx = (cx + 0.5) * CHUNK, mz = (cz + 0.5) * CHUNK;
      const d = Math.hypot(mx - cam.x, mz - cam.z);
      if (d > R) continue;
      const k = this.key(cx, cz);
      if (!this.chunks.has(k)) missing.push([d, cx, cz, k]);
    }
    missing.sort((a, b) => a[0] - b[0]);
    for (const [d, cx, cz, k] of missing) {
      if (!force && performance.now() - t0 > budgetMs && built > 0) break;
      this.chunks.set(k, { cx, cz, data: this.genChunk(cx, cz) });
      built++;
      void d;
    }
    // forget far chunks
    for (const [k, c] of this.chunks) {
      const mx = (c.cx + 0.5) * CHUNK, mz = (c.cz + 0.5) * CHUNK;
      if (Math.hypot(mx - cam.x, mz - cam.z) > R + CHUNK * 2) this.chunks.delete(k);
    }
    const moved = Math.hypot(cam.x - this.lastX, cam.z - this.lastZ);
    if (!force && built === 0 && moved < 6 && Math.abs(yaw - this.lastYaw) < 0.12) return;
    this.lastX = cam.x; this.lastZ = cam.z; this.lastYaw = yaw;
    this.fill(cam, yaw);
  }

  fill(cam, yaw) {
    const counts = [0, 0, 0, 0, 0];
    const M = this.meshes;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const near2 = this.near * this.near, far2 = this.far * this.far, sh2 = this.shrubR * this.shrubR;
    const e = this.mtx.elements;
    for (const c of this.chunks.values()) {
      const d = c.data;
      for (let i = 0; i < d.length; i += 7) {
        const kind = d[i], x = d[i + 1], y = d[i + 2], z = d[i + 3], s = d[i + 4], rot = d[i + 5], bc = d[i + 6];
        const dx = x - cam.x, dz = z - cam.z;
        const r2 = dx * dx + dz * dz;
        if (r2 > far2) continue;
        // skip things well behind the camera
        if (r2 > 900 && (dx * fx + dz * fz) < -0.45 * Math.sqrt(r2)) continue;
        let slot;
        if (kind === 0) slot = r2 < near2 ? 0 : 1;
        else if (kind === 1) slot = 2;
        else if (kind === 3) slot = 3;
        else { if (r2 > sh2) continue; slot = 4; }
        if (counts[slot] >= this.caps[slot]) continue;
        const sc = kind === 0 ? s * 1.05 : kind === 3 ? s * (0.8 + (rot % 1) * 0.9) : s;
        const sy = kind === 3 ? sc * (0.7 + ((rot * 3.1) % 1) * 0.6) : sc;
        const cr = Math.cos(rot), sr = Math.sin(rot);
        const o = counts[slot] * 16;
        const arr = M[slot].instanceMatrix.array;
        arr[o] = cr * sc; arr[o + 1] = 0; arr[o + 2] = -sr * sc; arr[o + 3] = 0;
        arr[o + 4] = 0; arr[o + 5] = sy; arr[o + 6] = 0; arr[o + 7] = 0;
        arr[o + 8] = sr * sc; arr[o + 9] = 0; arr[o + 10] = cr * sc; arr[o + 11] = 0;
        arr[o + 12] = x; arr[o + 13] = y - (kind === 3 ? 0.3 * sy : 0.1); arr[o + 14] = z; arr[o + 15] = 1;
        if (slot >= 3) {
          const ca = M[slot].instanceColor.array, co = counts[slot] * 3;
          // tint by land: red rock low, grey higher; scrub green to dry
          const v = (rot * 7.3) % 1;
          if (slot === 3) {
            if (bc < 1.4) this.col.copy(TINT.redA).lerp(TINT.redB, v * 0.5);
            else this.col.copy(TINT.greyA).lerp(TINT.greyB, v);
          } else {
            this.col.copy(bc < 0.8 ? TINT.scrubDesert : bc < 1.6 ? TINT.scrubCanyon : bc < 3.0 ? TINT.scrubForest : TINT.scrubHigh);
          }
          ca[co] = this.col.r; ca[co + 1] = this.col.g; ca[co + 2] = this.col.b;
        }
        counts[slot]++;
      }
    }
    for (let k = 0; k < 5; k++) {
      M[k].count = counts[k];
      M[k].instanceMatrix.clearUpdateRanges();
      M[k].instanceMatrix.addUpdateRange(0, counts[k] * 16);
      M[k].instanceMatrix.needsUpdate = true;
      if (M[k].instanceColor) {
        M[k].instanceColor.clearUpdateRanges();
        M[k].instanceColor.addUpdateRange(0, counts[k] * 3);
        M[k].instanceColor.needsUpdate = true;
      }
    }
    void e;
  }
}
