// Trees, cacti, boulders and scrub. Positions come from the same field the
// physics collides with. Drawn as a few instanced meshes refilled as you
// move; distant ones fade in through a dither so nothing pops.
import * as THREE from 'three';
import { propInCell, PROP_CELL, heightAt, baseHeight, biomeCoord, world } from './world.js';
import { nearestRoad, track } from './track.js';
import { atmo, patchMaterial } from './atmo.js';
import { hash2, rng, noise2, clamp, smoothstep } from './util.js';
import { CHUNK } from './terrain.js';
import { flora, makePlantMaterial, makeCactusMaterial } from './flora.js';
import { rocks, makeRockMaterial } from './rocks.js';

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
  redA: new THREE.Color('#9a6248'), redB: new THREE.Color('#ad8064'), greyA: new THREE.Color('#7e7a74'), greyB: new THREE.Color('#67645f'),
  scrubDesert: new THREE.Color('#b9ad86'), scrubCanyon: new THREE.Color('#a8a07a'), scrubForest: new THREE.Color('#8fa07a'), scrubHigh: new THREE.Color('#9aa38c'),
  grassDry: new THREE.Color('#d8c08a'), grassGreen: new THREE.Color('#9fb27a'), grassHigh: new THREE.Color('#b6b08a'),
  pineA: new THREE.Color('#e6eee0'), pineB: new THREE.Color('#c9d6b8'), cactus: new THREE.Color('#ffffff'),
};

// slots: one instanced mesh each
const S = { pineHi: 0, pineMid: 1, pineFar: 2, cactusHi: 3, cactusLo: 4, rock: 5, scrub: 6, fern: 7, grass: 8, rockB: 9, rockFar: 10 };

export class Props {
  constructor(scene, q) {
    this.q = q;
    const ph = q.phone;
    this.far = ph ? 420 : 620;
    this.shrubR = ph ? 90 : 160;
    this.tuftR2 = ph ? 40 * 40 : 75 * 75;
    // level of detail boundaries (metres) and the cross fade band
    this.L0 = ph ? 38 : 70; this.B0 = ph ? 8 : 12;
    this.L1 = ph ? 140 : 230; this.B1 = ph ? 15 : 25;
    this.LC = ph ? 60 : 110; this.BC = 15;
    this.LR = ph ? 70 : 140; this.BR = 15;
    const f = this.far;
    const a2c = !!q.msaa;
    const caps = ph ? [220, 900, 2600, 60, 260, 120, 900, 600, 1100, 120, 700] : [500, 2200, 5200, 140, 420, 260, 2400, 1600, 3200, 260, 1200];
    const plant = (lod, sway, bend) => makePlantMaterial({ a2c, sway, lod, bend });
    const mats = [
      plant([-2, -1, this.L0 - this.B0, this.L0], 1, [12, 0.45]),
      plant([this.L0 - this.B0, this.L0, this.L1 - this.B1, this.L1], 1, [12, 0.45]),
      plant([this.L1 - this.B1, this.L1, f * 0.9, f], 0.6, [12, 0.45]),
      makeCactusMaterial([-2, -1, this.LC - this.BC, this.LC]),
      makeCactusMaterial([this.LC - this.BC, this.LC, f * 0.75, f * 0.9]),
      makeRockMaterial([-2, -1, this.LR - this.BR, this.LR]),
      plant([-2, -1, this.shrubR * 0.75, this.shrubR], 0.4, [1.2, 0.07]),
      plant([-2, -1, this.shrubR * 0.75, this.shrubR], 0.3, [0.5, 0.06]),
      plant([-2, -1, this.shrubR * 0.6, this.shrubR * 0.8], 0.8, [0.8, 0.13]),
      makeRockMaterial([-2, -1, this.LR - this.BR, this.LR]),
      makeRockMaterial([this.LR - this.BR, this.LR, f * 0.75, f * 0.9]),
    ];
    const G = flora.geo;
    const geos = [G.pineHi, G.pineMid, G.pineFar, G.cactusHi, G.cactusLo, rocks.geo.rock0, G.scrub, G.fern, G.tuft, rocks.geo.rock1, rocks.geo.rockFar];
    this.meshes = [];
    for (let k = 0; k < geos.length; k++) {
      const m = new THREE.InstancedMesh(geos[k], mats[k], caps[k]);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.visible = false;
      m.frustumCulled = false;
      m.castShadow = k === S.pineHi || k === S.pineMid || k === S.cactusHi || k === S.cactusLo || k === S.rock || k === S.rockB || k === S.rockFar;
      m.receiveShadow = k !== S.pineFar;
      if (mats[k].map) {
        // shadows cut out by the foliage alpha
        m.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: flora.color, alphaTest: 0.5 });
      }
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(caps[k] * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      scene.add(m);
      this.meshes.push(m);
    }
    this.caps = caps;
    this.chunks = new Map();
    this.queue = [];
    this.lastX = 1e9; this.lastZ = 1e9; this.lastYaw = 1e9;
    this.col = new THREE.Color();
  }

  // Show every kind for the warm-up frames so no shader compiles mid race.
  warmAll(on) {
    this.forceAll = on;
    this.meshes.forEach((m, k) => {
      const c = this.counts ? this.counts[k] : 0;
      m.count = on ? Math.max(1, c) : c;
      m.visible = on || c > 0;
    });
  }

  key(cx, cz) { return (cx + 2048) * 4096 + (cz + 2048); }

  // Build the list of props in one chunk (cheap enough to do one per frame).
  genChunk(cx, cz) {
    const out = [];
    const p = { x: 0, z: 0, r: 0, kind: 0, scale: 1, d: 0, rot: 0, bc: 0 };
    const rn = { s: 0, d: 0 };
    const c0 = Math.floor((cx * CHUNK) / PROP_CELL), c1 = Math.floor(((cx + 1) * CHUNK) / PROP_CELL);
    const r0 = Math.floor((cz * CHUNK) / PROP_CELL), r1 = Math.floor(((cz + 1) * CHUNK) / PROP_CELL);
    for (let gz = r0; gz < r1; gz++) for (let gx = c0; gx < c1; gx++) {
      if (!propInCell(gx, gz, p)) continue;
      const y = heightAt(p.x, p.z);
      // rocks past the canyon take the forest's grey, not the desert's red
      let bc = p.bc;
      if (p.kind === 3 && nearestRoad(p.x, p.z, rn) && rn.s > 3950) bc = Math.max(bc, 1.0 + 0.7 * smoothstep(3950, 4250, rn.s));
      out.push(p.kind, p.x, y, p.z, p.scale, p.rot, bc);
    }
    // decorative scrub on a finer grid (not solid)
    const SC = 6;
    const near = { s: 0, d: 0 };
    for (let gz = Math.floor((cz * CHUNK) / SC); gz < Math.floor(((cz + 1) * CHUNK) / SC); gz++) {
      for (let gx = Math.floor((cx * CHUNK) / SC); gx < Math.floor(((cx + 1) * CHUNK) / SC); gx++) {
        const h0 = hash2(gx * 3 + 1, gz * 7 + 5);
        const x = (gx + hash2(gx, gz + 31)) * SC, z = (gz + hash2(gx + 17, gz)) * SC;
        let bc = biomeCoord(baseHeight(x, z));
        const hasRoad = nearestRoad(x, z, near);
        if (hasRoad && near.s > 3950) bc = Math.max(bc, 1.0 + 0.7 * smoothstep(3950, 4250, near.s));
        const dens = bc < 0.8 ? 0.16 : bc < 1.6 ? 0.1 : bc < 3.0 ? 0.34 : 0.08;
        if (h0 > dens * (0.6 + 0.6 * noise2(x * 0.01, z * 0.01))) continue;
        if (hasRoad && Math.abs(near.d) < 6.6) continue;
        const y = heightAt(x, z);
        out.push(4, x, y, z, 0.6 + hash2(gx + 5, gz + 9) * 0.9, h0 * 40, bc);
      }
    }
    // the canyon: blocks fallen from the cliffs lie at their feet (drawn only: nothing to hit near the road)
    {
      const WC = 7;
      for (let gz = Math.floor((cz * CHUNK) / WC); gz < Math.floor(((cz + 1) * CHUNK) / WC); gz++) {
        for (let gx = Math.floor((cx * CHUNK) / WC); gx < Math.floor(((cx + 1) * CHUNK) / WC); gx++) {
          const h0 = hash2(gx * 7 + 11, gz * 5 + 3);
          if (h0 > 0.16) continue;
          const x = (gx + 0.15 + 0.7 * hash2(gx + 61, gz + 5)) * WC, z = (gz + 0.15 + 0.7 * hash2(gx + 3, gz + 71)) * WC;
          if (!nearestRoad(x, z, near) || near.s < 2300 || near.s > 3840) continue;
          const ad = Math.abs(near.d);
          if (ad < 14.5 || ad > 21) continue;
          out.push(7, x, heightAt(x, z), z, 1.0 + 1.2 * hash2(gx + 9, gz + 23), h0 * 40, 1.0);
        }
      }
    }
    // fine ground cover close to the road: tufts and low scrub between the bigger plants (drawn only near the eye)
    const FC = 2.5;
    for (let gz = Math.floor((cz * CHUNK) / FC); gz < Math.floor(((cz + 1) * CHUNK) / FC); gz++) {
      for (let gx = Math.floor((cx * CHUNK) / FC); gx < Math.floor(((cx + 1) * CHUNK) / FC); gx++) {
        const h0 = hash2(gx * 5 + 3, gz * 11 + 7);
        if (h0 > 0.36) continue;
        const x = (gx + hash2(gx + 3, gz + 41)) * FC, z = (gz + hash2(gx + 29, gz + 2)) * FC;
        let bc = biomeCoord(baseHeight(x, z));
        const hasRoad = nearestRoad(x, z, near);
        if (hasRoad && near.s > 3950) bc = Math.max(bc, 1.0 + 0.7 * smoothstep(3950, 4250, near.s));
        const dens = bc < 0.8 ? 0.2 : bc < 1.6 ? 0.17 : bc < 3.0 ? 0.58 : 0.24;
        if (h0 > dens * (0.55 + 0.8 * noise2(x * 0.02 + 7, z * 0.02))) continue;
        if (hasRoad && Math.abs(near.d) < 6.0) continue;
        out.push(5, x, heightAt(x, z), z, 0.45 + hash2(gx + 8, gz + 1) * 0.55, h0 * 300, bc);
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
    const M = this.meshes;
    const counts = new Array(M.length).fill(0);
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);
    const far2 = this.far * this.far, sh2 = this.shrubR * this.shrubR;
    const { L0, B0, L1, B1, LC, BC, LR, BR } = this;
    const put = (slot, x, y, z, sc, sy, rot, tint, sz = sc) => {
      if (counts[slot] >= this.caps[slot]) return;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const o = counts[slot] * 16;
      const arr = M[slot].instanceMatrix.array;
      arr[o] = cr * sc; arr[o + 1] = 0; arr[o + 2] = -sr * sc; arr[o + 3] = 0;
      arr[o + 4] = 0; arr[o + 5] = sy; arr[o + 6] = 0; arr[o + 7] = 0;
      arr[o + 8] = sr * sz; arr[o + 9] = 0; arr[o + 10] = cr * sz; arr[o + 11] = 0;
      arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
      const ca = M[slot].instanceColor.array, co = counts[slot] * 3;
      ca[co] = tint.r; ca[co + 1] = tint.g; ca[co + 2] = tint.b;
      counts[slot]++;
    };
    for (const c of this.chunks.values()) {
      const d = c.data;
      for (let i = 0; i < d.length; i += 7) {
        const kind = d[i], x = d[i + 1], y = d[i + 2], z = d[i + 3], s = d[i + 4], rot = d[i + 5], bc = d[i + 6];
        const dx = x - cam.x, dz = z - cam.z;
        const r2 = dx * dx + dz * dz;
        if (r2 > far2) continue;
        // skip things well behind the camera
        if (r2 > 900 && (dx * fx + dz * fz) < -0.45 * Math.sqrt(r2)) continue;
        const v = (rot * 7.3) % 1;
        if (kind === 0) {
          const dd = Math.sqrt(r2);
          const sc = s * 1.05;
          this.col.copy(TINT.pineA).lerp(TINT.pineB, v);
          if (dd < L0) put(S.pineHi, x, y - 0.1, z, sc, sc, rot, this.col);
          if (dd > L0 - B0 && dd < L1) put(S.pineMid, x, y - 0.1, z, sc, sc, rot, this.col);
          if (dd > L1 - B1) put(S.pineFar, x, y - 0.1, z, sc, sc, rot, this.col);
        } else if (kind === 1) {
          const dd = Math.sqrt(r2);
          if (dd < LC) put(S.cactusHi, x, y - 0.15, z, s, s, rot, TINT.cactus);
          if (dd > LC - BC) put(S.cactusLo, x, y - 0.15, z, s, s, rot, TINT.cactus);
        } else if (kind === 3) {
          const sc = s * (0.8 + (rot % 1) * 0.9);
          const sy = sc * (0.7 + ((rot * 3.1) % 1) * 0.6);
          if (bc < 1.4) this.col.copy(TINT.redA).lerp(TINT.redB, v * 0.5);
          else this.col.copy(TINT.greyA).lerp(TINT.greyB, v);
          const dd = Math.sqrt(r2);
          if (dd < LR) put(((rot * 5.1) % 1) < 0.5 ? S.rock : S.rockB, x, y - 0.3 * sy, z, sc, sy, rot, this.col);
          if (dd > LR - BR) put(S.rockFar, x, y - 0.3 * sy, z, sc, sy, rot, this.col);
        } else if (kind === 7) {
          // blocks fallen from the canyon walls
          const v2 = (x * 0.37 + z * 0.61) % 1;
          this.col.copy(TINT.redA).lerp(TINT.redB, Math.abs(v2) * 0.6);
          const dd = Math.sqrt(r2);
          const sy = s * 1.4, yb = y - 0.35 * sy;
          if (dd < LR) put(Math.abs(v2) < 0.5 ? S.rock : S.rockB, x, yb, z, s, sy, rot, this.col, s * 0.85);
          if (dd > LR - BR) put(S.rockFar, x, yb, z, s, sy, rot, this.col, s * 0.85);
        } else if (kind === 5) {
          if (r2 > this.tuftR2) continue;
          const pick = (rot * 13.7) % 1;
          if (bc < 1.15) {
            if (pick < 0.3) { this.col.copy(bc < 0.8 ? TINT.scrubDesert : TINT.scrubCanyon); put(S.scrub, x, y - 0.04, z, s * 0.8, s * 0.55, rot, this.col); }
            else { this.col.copy(TINT.grassDry); put(S.grass, x, y - 0.02, z, s * 0.8, s * 0.6, rot, this.col); }
          } else if (bc < 2.75) {
            this.col.copy(TINT.grassGreen); put(S.grass, x, y - 0.02, z, s, s * 0.8, rot, this.col);
          } else {
            this.col.copy(TINT.grassHigh); put(S.grass, x, y - 0.02, z, s, s * 0.7, rot, this.col);
          }
        } else {
          if (r2 > sh2) continue;
          // ground cover by land: scrub and dry grass low, ferns in the forest, grass up high
          const pick = (rot * 13.7) % 1;
          if (bc < 1.15) {
            if (pick < 0.62) { this.col.copy(bc < 0.8 ? TINT.scrubDesert : TINT.scrubCanyon); put(S.scrub, x, y - 0.05, z, s, s, rot, this.col); }
            else { this.col.copy(TINT.grassDry); put(S.grass, x, y - 0.03, z, s * 0.9, s * 0.8, rot, this.col); }
          } else if (bc < 2.75) {
            if (pick < 0.55) { this.col.copy(TINT.scrubForest); put(S.fern, x, y - 0.05, z, s * 1.1, s * 1.1, rot, this.col); }
            else { this.col.copy(TINT.grassGreen); put(S.grass, x, y - 0.03, z, s, s, rot, this.col); }
          } else {
            if (pick < 0.35) { this.col.copy(TINT.scrubHigh); put(S.scrub, x, y - 0.05, z, s * 0.8, s * 0.6, rot, this.col); }
            else { this.col.copy(TINT.grassHigh); put(S.grass, x, y - 0.03, z, s, s * 0.8, rot, this.col); }
          }
        }
      }
    }
    this.counts = counts;
    for (let k = 0; k < M.length; k++) {
      M[k].count = this.forceAll ? Math.max(1, counts[k]) : counts[k];
      M[k].visible = this.forceAll || counts[k] > 0;
      M[k].instanceMatrix.clearUpdateRanges();
      M[k].instanceMatrix.addUpdateRange(0, counts[k] * 16);
      M[k].instanceMatrix.needsUpdate = true;
      M[k].instanceColor.clearUpdateRanges();
      M[k].instanceColor.addUpdateRange(0, counts[k] * 3);
      M[k].instanceColor.needsUpdate = true;
    }
  }
}
