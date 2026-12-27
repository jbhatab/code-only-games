// The road surface and everything built beside it: marker posts, chevron
// boards, stone walls, the steel bridge, the river, and the arches.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { track, STEP, ROAD_HALF, SHOULDER, SURF, FINISH_RUNOFF } from './track.js';
import { roadSurface, heightNear, bridgeMask, world, riverX, riverBed, BRIDGE_HALF } from './world.js';
import { line } from './ai.js';
import { atmo, patchMaterial } from './atmo.js';
import { canvasTexture } from './textures.js';
import { clamp, rng } from './util.js';

const PIECE = 60; // samples per road piece (120 m)
const RH = ROAD_HALF, SH = SHOULDER;
const COLS = [-(RH + SH + 1.4), -(RH + SH), -(RH + 0.35), -RH, -(RH - 0.4), -1.3, 0, 1.3, RH - 0.4, RH, RH + 0.35, RH + SH, RH + SH + 1.4];
const BCOLS = [-BRIDGE_HALF, -RH, -(RH - 0.4), -1.3, 0, 1.3, RH - 0.4, RH, BRIDGE_HALF];

export function makeRoadMaterial(noiseTex, envMaps) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, envMapIntensity: 0.6 });
  mat.envMap = envMaps[0];
  const secs = track.sections.map((s) => s.s0);
  patchMaterial(mat, (shader) => {
    shader.uniforms.uB = { value: new THREE.Vector4(secs[1], secs[2], secs[3], secs[4]) };
    shader.uniforms.uBridge = { value: new THREE.Vector2(track.bridge.s0, track.bridge.s1) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRoad;\nvarying vec3 vRoad;\nvarying vec3 vWPos2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad;\nvWPos2 = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vRoad;
varying vec3 vWPos2;
uniform sampler2D uNoise;
uniform vec4 uB;
uniform vec2 uBridge;
uniform float uWet, uSnow, uTime;
float roadRough = 0.8;
float puddle = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float s = vRoad.x, d = vRoad.y, lineOff = vRoad.z;
  float ad = abs(d);
  vec2 p = vWPos2.xz;
  float n1 = texture2D(uNoise, p * 0.05).r;
  float n2 = texture2D(uNoise, p * 0.23).g;
  float n3 = texture2D(uNoise, p * 0.9).b;
  float sp = texture2D(uNoise, p * 0.61).a;
  // which surface: sand, tarmac, mud, gravel, snow
  float w1 = smoothstep(uB.x - 50.0, uB.x + 50.0, s);
  float w2 = smoothstep(uB.y - 50.0, uB.y + 50.0, s);
  float w3 = smoothstep(uB.z - 50.0, uB.z + 50.0, s);
  float w4 = smoothstep(uB.w - 50.0, uB.w + 50.0, s);
  float onBridge = step(uBridge.x, s) * step(s, uBridge.y);
  // wheel tracks follow the racing line
  float tr = min(abs(d - lineOff - 0.8), abs(d - lineOff + 0.8));
  float tracks = 1.0 - smoothstep(0.25, 0.75, tr + (n2 - 0.5) * 0.4);
  // sand: packed darker in the driven line, loose and pale at the edges
  vec3 sand = mix(vec3(0.42, 0.25, 0.13), vec3(0.52, 0.32, 0.17), n1) * (0.92 + 0.1 * sin(p.x * 2.1 + p.y * 0.7 + n2 * 4.0));
  sand = mix(sand, vec3(0.27, 0.16, 0.085), tracks * 0.75);
  sand = mix(sand, vec3(0.66, 0.42, 0.22), smoothstep(${(RH - 1.6).toFixed(2)}, ${(RH - 0.2).toFixed(2)}, ad) * 0.7);
  // tarmac: aggregate, sealed patches, white edge lines and centre dashes
  vec3 tar = vec3(0.075, 0.075, 0.08) * (0.8 + 0.4 * n2 + 0.25 * sp) * (0.85 + 0.3 * n1);
  tar = mix(tar, tar * 0.6, smoothstep(0.62, 0.66, n1) * 0.7);
  float edgeL = (1.0 - smoothstep(0.08, 0.13, abs(ad - (${(RH - 0.35).toFixed(2)})))) * step(0.15, n3 + 0.3);
  float dash = (1.0 - smoothstep(0.06, 0.1, ad)) * step(0.5, fract(s / 12.0));
  tar = mix(tar, vec3(0.75, 0.75, 0.72), max(edgeL, dash) * 0.9);
  // mud: dark, glossy ruts, puddles in the low spots
  vec3 mud = mix(vec3(0.16, 0.11, 0.07), vec3(0.24, 0.17, 0.11), n1);
  mud = mix(mud, vec3(0.10, 0.07, 0.05), tracks * 0.6);
  float pud = smoothstep(0.58, 0.64, texture2D(uNoise, p * 0.035 + 0.5).r * 0.7 + n2 * 0.3) * (1.0 - smoothstep(${(RH - 0.6).toFixed(2)}, ${RH.toFixed(2)}, ad));
  // gravel: grey with stones
  vec3 grav = mix(vec3(0.34, 0.32, 0.30), vec3(0.45, 0.43, 0.40), n1) * (0.8 + 0.35 * sp);
  grav = mix(grav, vec3(0.24, 0.23, 0.22), tracks * 0.5);
  // snow: white with compacted grey ruts
  vec3 snw = mix(vec3(0.80, 0.84, 0.90), vec3(0.92, 0.95, 1.0), n1);
  snw = mix(snw, vec3(0.50, 0.53, 0.58), tracks * 0.7);
  vec3 c = sand;
  c = mix(c, tar, w1);
  c = mix(c, mud, w2);
  c = mix(c, grav, w3);
  c = mix(c, snw, w4);
  // bridge deck: steel plate and timber
  vec3 deck = vec3(0.16, 0.15, 0.14) * (0.8 + 0.4 * step(0.5, fract(s * 1.5)) * n2);
  c = mix(c, deck, onBridge);
  // verge
  float verge = smoothstep(${RH.toFixed(2)}, ${(RH + 0.3).toFixed(2)}, ad);
  vec3 vc = mix(vec3(0.42, 0.36, 0.28), vec3(0.3, 0.27, 0.22), n2) * (0.8 + 0.4 * sp);
  vc = mix(vc, vec3(0.78, 0.83, 0.9), w4);
  c = mix(c, vc, verge * (1.0 - onBridge));
  // fresh snow drifts over the edges as the storm builds
  c = mix(c, vec3(0.88, 0.92, 0.98), uSnow * smoothstep(0.55, 0.85, n1 + verge * 0.6 - tracks * 0.4) * 0.8);
  roadRough = mix(0.9, 0.7, w1) ;
  roadRough = mix(roadRough, 0.55, w2 * (1.0 - w3));
  roadRough = mix(roadRough, 0.5, w4);
  puddle = pud * w2 * (1.0 - w3) * (1.0 - onBridge);
  c = mix(c, vec3(0.03, 0.03, 0.035), puddle * 0.85);
  diffuseColor.rgb = c;
}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
// the land around has no sky map, so the road takes its sky light from the hemisphere too
iblIrradiance *= 0.0;
// dry dirt and snow barely mirror the sky; wet roads and puddles do
radiance *= mix(0.25, 1.0, clamp(uWet * 0.45 + puddle, 0.0, 1.0));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = roadRough;
roughnessFactor = mix(roughnessFactor, 0.22, uWet * (1.0 - smoothstep(${RH.toFixed(2)}, ${(RH + 0.4).toFixed(2)}, abs(vRoad.y))));
roughnessFactor = mix(roughnessFactor, 0.04, puddle);`);
  });
  return mat;
}

const pt = { x: 0, y: 0, z: 0 };
function frame(i) {
  const tx = track.TX[i], tz = track.TZ[i];
  return { tx, tz, rx: -tz, rz: tx };
}

// Road pieces as separate meshes so they cull and stream with distance.
export function buildRoad(scene, mat) {
  const pieces = [];
  for (let i0 = 0; i0 < track.N - 1; i0 += PIECE) {
    const i1 = Math.min(track.N - 1, i0 + PIECE);
    const pos = [], nrm = [], road = [], idx = [];
    let rows = 0;
    let lastCols = -1;
    for (let i = i0; i <= i1; i++) {
      const s = i * STEP;
      const br = bridgeMask(s) > 0.5;
      const cols = br ? BCOLS : COLS;
      if (lastCols >= 0 && cols.length !== lastCols) {
        // start a fresh strip when the cross section changes
        rows = 0;
      }
      const f = frame(i);
      const lo = line.off[i];
      const base = pos.length / 3;
      for (let c = 0; c < cols.length; c++) {
        const d = cols[c];
        const x = track.X[i] + f.rx * d, z = track.Z[i] + f.rz * d;
        let y;
        if (br) y = track.Y[i] + 0.02;
        else if (Math.abs(d) > RH + SH + 0.01) y = heightNear(x, z, s, d) - 0.25;
        else y = roadSurface(s, d) + 0.03;
        pos.push(x, y, z);
        nrm.push(0, 1, 0);
        road.push(s, d, lo);
      }
      if (rows > 0) {
        const n = cols.length;
        const prev = base - n;
        for (let c = 0; c < n - 1; c++) {
          const a = prev + c, b = prev + c + 1, cc = base + c, dd = base + c + 1;
          idx.push(a, b, cc, b, dd, cc);
        }
      }
      rows++;
      lastCols = cols.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('aRoad', new THREE.Float32BufferAttribute(road, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData.s0 = i0 * STEP; mesh.userData.s1 = i1 * STEP;
    scene.add(mesh);
    pieces.push(mesh);
  }
  return pieces;
}

// ---- small helpers for building merged props ---------------------------------------
function colored(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (geo.index) return geo.toNonIndexed();
  return geo;
}
function boxAt(w, h, l, x, y, z, rotY, hex, rotX = 0, rotZ = 0) {
  const g = new THREE.BoxGeometry(w, h, l);
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  m.setPosition(x, y, z);
  g.applyMatrix4(m);
  return colored(g, hex);
}
function strip(g) { // keep only the attributes every merged part shares
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}

// Roadside furniture, merged into a handful of meshes.
export function buildRoadside(scene, noiseTex) {
  const groups = [];
  const r = rng(77);
  const stdMat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.1 }));

  // marker posts: white with a black band and a reflector that glows in headlights
  const postGeo = [];
  const reflGeo = [];
  for (let s = 30; s < track.length - 20; s += 40) {
    if (bridgeMask(s) > 0.01) continue;
    const i = Math.round(s / STEP);
    const f = frame(i);
    for (const side of [-1, 1]) {
      const d = side * (RH + SH + 0.45);
      const x = track.X[i] + f.rx * d, z = track.Z[i] + f.rz * d;
      const y = roadSurface(s, d) - 0.1;
      const rot = Math.atan2(f.tx, f.tz);
      postGeo.push(strip(boxAt(0.12, 1.1, 0.12, x, y + 0.55, z, rot, '#e8e6df')));
      postGeo.push(strip(boxAt(0.125, 0.18, 0.125, x, y + 0.88, z, rot, '#1a1a1a')));
      reflGeo.push(strip(boxAt(0.13, 0.12, 0.13, x, y + 0.98, z, rot, side > 0 ? '#ff3a20' : '#ffffff')));
    }
  }
  const posts = new THREE.Mesh(mergeGeometries(postGeo), stdMat);
  posts.castShadow = false;
  posts.receiveShadow = true;
  scene.add(posts);
  groups.push(posts);
  const reflMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  patchMaterial(reflMat, (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uHeadOn;\nuniform vec3 uHeadPos, uHeadDir;\nvarying vec3 vRP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  // a reflector only lights up inside the headlight beam
  vec3 toP = vRP - uHeadPos;
  float dl = length(toP);
  float cone = smoothstep(0.55, 0.9, dot(toP / max(dl, 0.001), uHeadDir));
  diffuseColor.rgb *= 0.22 + uHeadOn * cone * (1.0 - smoothstep(15.0, 110.0, dl)) * 2.6;
}`);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  });
  const refl = new THREE.Mesh(mergeGeometries(reflGeo), reflMat);
  scene.add(refl);
  groups.push(refl);

  // chevron boards on the outside of the tight corners
  const chevTex = canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = '#c8102e'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    for (let k = 0; k < 3; k++) {
      const x0 = 30 + k * 75;
      g.beginPath();
      g.moveTo(x0, 14); g.lineTo(x0 + 34, 14); g.lineTo(x0 + 70, 64); g.lineTo(x0 + 34, 114); g.lineTo(x0, 114); g.lineTo(x0 + 36, 64);
      g.closePath(); g.fill();
    }
  });
  const chevGeo = [];
  for (const c of track.corners) {
    if (c.radius > 95) continue;
    const n = c.radius < 30 ? 6 : 4;
    const span = Math.min(c.s1 - c.s0, 26 + c.radius * 0.7);
    for (let k = 0; k < n; k++) {
      const s = c.sApex - span / 2 + (span * k) / (n - 1);
      const i = Math.round(s / STEP);
      const f = frame(i);
      const d = -c.dir * (RH + SH + 1.6); // outside of the corner
      const x = track.X[i] + f.rx * d, z = track.Z[i] + f.rz * d;
      const y = roadSurface(s, d);
      const g = new THREE.PlaneGeometry(1.4, 0.7);
      // arrows point toward the turn; boards face the oncoming car
      if (c.dir < 0) { const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setX(q, 1 - uv.getX(q)); }
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(-f.tx, -f.tz));
      m.setPosition(x, y + 1.25, z);
      g.applyMatrix4(m);
      chevGeo.push(g);
      // two legs
      const lg = new THREE.BoxGeometry(0.06, 1.0, 0.06);
      for (const o of [-0.5, 0.5]) {
        const lgc = lg.clone();
        lgc.translate(x + f.rx * o * c.dir * 0 + (-f.tz) * 0, y + 0.45, z);
        void lgc;
      }
    }
  }
  if (chevGeo.length) {
    const chevMat = patchMaterial(new THREE.MeshStandardMaterial({ map: chevTex, roughness: 0.5, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: chevTex, emissiveIntensity: 0.0 }), (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uHeadOn;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uHeadOn * 0.6;');
    });
    const chev = new THREE.Mesh(mergeGeometries(chevGeo), chevMat);
    scene.add(chev);
    groups.push(chev);
  }

  // stone guard walls on the drop side of the switchbacks
  const wallGeo = [];
  for (const w of track.walls) {
    for (let s = w.s0; s < w.s1; s += 4) {
      const i = Math.round(s / STEP);
      if (i >= track.N - 2) break;
      const f = frame(i);
      const d = w.side * (RH + SH + 0.55);
      const x = track.X[i] + f.rx * d, z = track.Z[i] + f.rz * d;
      const y = roadSurface(s, Math.sign(d) * (RH + SH));
      const rot = Math.atan2(f.tx, f.tz);
      const shade = r() < 0.5 ? '#8a8478' : '#77716a';
      wallGeo.push(strip(boxAt(0.6, 0.95 + r() * 0.1, 4.15, x, y + 0.3, z, rot, shade)));
      wallGeo.push(strip(boxAt(0.66, 0.12, 4.2, x, y + 0.84, z, rot, '#a39d92')));
    }
  }
  if (wallGeo.length) {
    const walls = new THREE.Mesh(mergeGeometries(wallGeo), stdMat);
    walls.castShadow = true; walls.receiveShadow = true;
    scene.add(walls);
    groups.push(walls);
  }
  return groups;
}

// The steel truss bridge over the gorge, its piers and the river below.
export function buildBridge(scene, envMaps) {
  const br = track.bridge;
  const i0 = Math.round(br.s0 / STEP), i1 = Math.round(br.s1 / STEP);
  const ax = track.X[i0], az = track.Z[i0], bx = track.X[i1], bz = track.Z[i1];
  const len = Math.hypot(bx - ax, bz - az);
  const tx = (bx - ax) / len, tz = (bz - az) / len;
  const rx = -tz, rz = tx;
  const rot = Math.atan2(tx, tz);
  const parts = [];
  const steel = '#7a2f22', steelDark = '#3a2420', concrete = '#8d8a84';
  const at = (u, v) => ({ x: ax + tx * u + rx * v, z: az + tz * u + rz * v, y: track.Y[i0] + (track.Y[i1] - track.Y[i0]) * (u / len) + Math.sin((u / len) * Math.PI) * 1.2 });
  // deck girders under the road
  for (const v of [-BRIDGE_HALF + 0.3, -1.5, 1.5, BRIDGE_HALF - 0.3]) {
    for (let u = 0; u < len; u += 10) {
      const p = at(u + 5, v);
      parts.push(strip(boxAt(0.35, 1.3, 10.1, p.x, p.y - 0.75, p.z, rot, steelDark)));
    }
  }
  // the truss sides
  const H = 5.2;
  for (const side of [-1, 1]) {
    const v = side * (BRIDGE_HALF + 0.25);
    for (let u = 0; u <= len; u += 10) {
      const p = at(u, v);
      parts.push(strip(boxAt(0.35, H, 0.35, p.x, p.y + H / 2, p.z, rot, steel)));
      if (u + 10 <= len) {
        const q = at(u + 5, v);
        // top and bottom chords
        parts.push(strip(boxAt(0.45, 0.45, 10.2, q.x, q.y + H, q.z, rot, steel)));
        parts.push(strip(boxAt(0.4, 0.5, 10.2, q.x, q.y + 0.25, q.z, rot, steel)));
        // diagonal, alternating
        const dir = (u / 10) % 2 ? 1 : -1;
        const diag = Math.atan2(10, H);
        parts.push(strip(boxAt(0.22, Math.hypot(10, H), 0.22, q.x, q.y + H / 2, q.z, rot, steel, dir * diag)));
        // rail
        parts.push(strip(boxAt(0.12, 0.12, 10.1, q.x - rx * side * 0.4, q.y + 1.0, q.z - rz * side * 0.4, rot, '#c9c3b8')));
      }
    }
  }
  // portal beams overhead
  for (let u = 0; u <= len; u += 20) {
    const p = at(u, 0);
    parts.push(strip(boxAt(BRIDGE_HALF * 2 + 0.9, 0.4, 0.4, p.x, p.y + H, p.z, rot, steel)));
  }
  // piers down to the river
  const r = world.river;
  for (const fu of [0.33, 0.67]) {
    const p = at(len * fu, 0);
    const bed = riverBed(p.z, r) - 2;
    const h = p.y - 1.4 - bed;
    parts.push(strip(boxAt(BRIDGE_HALF * 2 - 1, h, 2.4, p.x, bed + h / 2, p.z, rot, concrete)));
    parts.push(strip(boxAt(BRIDGE_HALF * 2 + 1, 1.2, 3.0, p.x, p.y - 1.9, p.z, rot, concrete)));
  }
  // abutments
  for (const u of [-3, len + 3]) {
    const p = at(u, 0);
    parts.push(strip(boxAt(BRIDGE_HALF * 2 + 2, 7, 6, p.x, p.y - 4, p.z, rot, '#7b766c')));
  }
  const mat = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45, envMap: envMaps[3], envMapIntensity: 0.6 }));
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  // bridge lamps (glow at night)
  const lampGeo = [];
  for (let u = 15; u < len; u += 30) for (const side of [-1, 1]) {
    const p = at(u, side * (BRIDGE_HALF + 0.25));
    lampGeo.push(strip(boxAt(0.5, 0.25, 0.5, p.x, p.y + H - 0.4, p.z, rot, '#ffe0a8')));
  }
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  lampMat.color.setScalar(4);
  const lamps = new THREE.Mesh(mergeGeometries(lampGeo), lampMat);
  scene.add(lamps);

  // the river: a ribbon down the gorge
  const wpos = [], widx = [], wuv = [];
  const zA = r.z0 - 700, zB = r.z0 + 700;
  let rows = 0;
  for (let z = zA; z <= zB; z += 10) {
    const x = riverX(z, r);
    const xn = riverX(z + 1, r);
    const dx = xn - x, dz = 1;
    const l = Math.hypot(dx, dz);
    const nx = dz / l, nz = -dx / l;
    const y = riverBed(z, r) + 1.2;
    for (const w of [-16, 16]) {
      wpos.push(x + nx * w, y, z + nz * w);
      wuv.push(w / 16, z);
    }
    if (rows > 0) {
      const b = rows * 2;
      widx.push(b - 2, b, b - 1, b - 1, b, b + 1);
    }
    rows++;
  }
  const wgeo = new THREE.BufferGeometry();
  wgeo.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3));
  wgeo.setAttribute('uv', new THREE.Float32BufferAttribute(wuv, 2));
  wgeo.setIndex(widx);
  wgeo.computeVertexNormals();
  const wmat = new THREE.MeshStandardMaterial({ color: 0x18303a, roughness: 0.08, metalness: 0.0, envMap: envMaps[3], envMapIntensity: 1.2 });
  patchMaterial(wmat, (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRiv;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRiv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRiv;\nuniform sampler2D uNoise;\nuniform float uTime;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 q = vec2(vRiv.x * 3.0, vRiv.y * 0.05 + uTime * 0.35);
  float a = texture2D(uNoise, q).g, b = texture2D(uNoise, q * 2.3 + 0.4).b;
  normal = normalize(normal + vec3(a - 0.5, 0.0, b - 0.5) * 0.6);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float foam = smoothstep(0.62, 0.8, texture2D(uNoise, vec2(vRiv.x * 2.0, vRiv.y * 0.04 + uTime * 0.5)).r) * smoothstep(0.5, 1.0, abs(vRiv.x));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7, 0.75, 0.75), foam * 0.6);
}`);
  });
  const water = new THREE.Mesh(wgeo, wmat);
  scene.add(water);
  return { mesh, lamps, water, at, len, rot };
}

// Arches over the road: start, checkpoints, finish.
export function buildArches(scene) {
  const list = [];
  const mk = (s, label, colA, colB) => {
    const i = Math.round(s / STEP);
    const f = frame(i);
    const x = track.X[i], z = track.Z[i];
    const y = track.Y[i];
    const rot = Math.atan2(f.tx, f.tz);
    const W = RH + SH + 1.2;
    const parts = [];
    for (const side of [-1, 1]) {
      const px = x + f.rx * W * side, pz = z + f.rz * W * side;
      const py = roadSurface(s, side * (RH + SH)) ;
      parts.push(strip(boxAt(0.7, 9.2, 0.7, px, py + 4.4, pz, rot, '#222326')));
      parts.push(strip(boxAt(0.9, 0.5, 0.9, px, py + 0.25, pz, rot, '#111')));
    }
    parts.push(strip(boxAt(W * 2 + 0.8, 0.5, 0.6, x, y + 9.0, z, rot, '#222326')));
    const frameMesh = new THREE.Mesh(mergeGeometries(parts), patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.6 })));
    frameMesh.castShadow = true;
    scene.add(frameMesh);
    const tex = canvasTexture(1024, 160, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, w, 0);
      grd.addColorStop(0, colA); grd.addColorStop(1, colB);
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let k = 0; k < w; k += 40) g.fillRect(k, 0, 20, 10), g.fillRect(k + 20, h - 10, 20, 10);
      g.fillStyle = '#fff';
      g.font = 'italic 900 104px "Avenir Next Condensed", "Arial Narrow", Impact, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(label, w / 2, h / 2 + 6);
    });
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, W * 2 * 160 / 1024 * 1.6), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, fog: true, transparent: true }));
    banner.material.color.setScalar(1.6);
    banner.position.set(x, y + 7.9, z);
    banner.rotation.y = rot + Math.PI;
    scene.add(banner);
    list.push({ s, frame: frameMesh, banner });
  };
  mk(48, 'START', '#ff6a1f', '#e2702a');
  for (const cp of track.checkpoints) mk(cp, 'CHECKPOINT', '#1f8fff', '#5a3cff');
  mk(track.length - FINISH_RUNOFF, 'SUMMIT  FINISH', '#ff2a4a', '#ff8a1f');
  // floodlight towers over the run-off where the cars park after the line
  const fs = track.length - FINISH_RUNOFF + 120;
  const poles = [], faces = [];
  const lamps = [];
  for (const side of [-1, 1]) {
    for (const ds of [-62, 48]) {
      const j = Math.round((fs + ds) / STEP);
      const g = frame(j);
      const rot = Math.atan2(g.tx, g.tz);
      const W = RH + SH + 3.2;
      const px = track.X[j] + g.rx * W * side, pz = track.Z[j] + g.rz * W * side;
      const py = roadSurface(fs + ds, side * (RH + SH)) - 0.4;
      poles.push(strip(boxAt(0.32, 10.4, 0.32, px, py + 5.2, pz, rot, '#2a2b30')));
      poles.push(strip(boxAt(0.6, 1.0, 2.6, px - g.rx * side * 0.2, py + 10.4, pz - g.rz * side * 0.2, rot, '#16171b')));
      poles.push(strip(boxAt(1.2, 0.25, 1.2, px, py + 0.12, pz, rot, '#111')));
      faces.push(strip(boxAt(0.1, 0.72, 2.3, px - g.rx * side * 0.52, py + 10.4, pz - g.rz * side * 0.52, rot, '#ffffff')));
      lamps.push(new THREE.Vector3(px - g.rx * side * 0.7, py + 10.4, pz - g.rz * side * 0.7));
    }
  }
  const towers = new THREE.Mesh(mergeGeometries(poles), patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 })));
  towers.castShadow = true;
  scene.add(towers);
  const faceMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: true });
  faceMat.color.multiplyScalar(5);
  const lampFaces = new THREE.Mesh(mergeGeometries(faces), faceMat);
  scene.add(lampFaces);
  const fi = Math.round(fs / STEP);
  list.finish = { s: fs, x: track.X[fi], y: track.Y[fi], z: track.Z[fi], lamps, towers, lampFaces, tx: track.TX[fi], tz: track.TZ[fi] };
  return list;
}
