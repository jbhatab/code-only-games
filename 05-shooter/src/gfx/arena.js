// The foundry hall, drawn. Static structure is merged per material (a handful of draw calls); pistons, bridges and
// grates are instanced and follow the collision world every frame. Concrete and steel are box mapped in world space
// from the baked textures, so nothing needs UVs, and floors get puddles that mirror the hall.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { foundryMaterial, U } from './shaderlib.js';
import { KitBuilder, bevelBox, chamferCyl, lathe } from './kit.js';
import { HALF, WALL_H, BALC_Y, BALC_IN, PIT, CH, SLAG_PIT_Y, SLAG_CH_Y, PISTON_POS, PISTON_HALF } from '../sim/world.js';

const H = HALF;

// ---------- world mapped surface material ----------
function surfaceMaterial(T, kind) {
  const isSteel = kind === 'steel', isPaint = kind === 'paint';
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const uniforms = {
    tA: { value: isSteel ? T.steelA : isPaint ? T.paintA : T.concA },
    tN: { value: isSteel ? T.steelN : T.concN },
    tWet: { value: T.wet },
    uTile: { value: isSteel ? 2 : isPaint ? 3 : 4 },
    uWetK: { value: kind === 'conc' ? 1 : isSteel ? 0.6 : 0 },
    uBump: { value: isSteel ? 1.0 : 1.2 },
    uTint: { value: new THREE.Color(isPaint ? 0xffffff : 0xffffff) },
  };
  foundryMaterial(mat, {
    key: 'surf-' + kind, uniforms,
    vertDecl: 'varying vec3 vWN;\n',
    vert: 'vWN = normalize(mat3(modelMatrix) * objectNormal);\n',
    fragDecl: 'uniform sampler2D tA, tN, tWet; uniform float uTile, uWetK, uBump; uniform vec3 uTint; varying vec3 vWN;\n',
    onShader: (sh) => {
      const COLOR = /* glsl */`
      vec3 sN = normalize(vWN);
      vec3 sAx = abs(sN);
      vec2 sUV; vec3 sT, sB;
      if (sAx.y >= sAx.x && sAx.y >= sAx.z) { sUV = vWPos.xz; sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 0.0, 1.0); }
      else if (sAx.x >= sAx.z) { sUV = vec2(vWPos.z, vWPos.y); sT = vec3(0.0, 0.0, 1.0); sB = vec3(0.0, 1.0, 0.0); }
      else { sUV = vWPos.xy; sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 1.0, 0.0); }
      sUV /= uTile;
      vec4 sAlb = texture2D(tA, sUV);
      vec4 sNrm = texture2D(tN, sUV);
      float sWet = 0.0;
      if (sN.y > 0.8 && uWetK > 0.0) {
        vec4 wm = texture2D(tWet, vWPos.xz / 44.0 + 0.5);
        sWet = clamp(wm.x * uWetK + ${kind === 'conc' ? 'smoothstep(0.55, 0.35, sNrm.a) * 0.5 * uWetK' : '0.0'}, 0.0, 1.0);
        sWet *= smoothstep(1.2, 0.0, abs(vWPos.y)) + step(5.2, vWPos.y) * 0.6;
      }
      float sAO = 1.0;
      if (sAx.y < 0.6) sAO *= mix(0.5, 1.0, smoothstep(-0.2, 1.8, vWPos.y));
      if (sN.y > 0.6) {
        // dark where the floor meets the walls
        float dw = H_ - max(abs(vWPos.x), abs(vWPos.z));
        sAO *= mix(0.55, 1.0, smoothstep(0.0, 2.0, dw));
      }
      if (sN.y < -0.6) sAO *= 0.7;
      // below the deck everything is scorched black by the slag with soot streaks running up
      float sBelow = (vWPos.y < -0.02 && sAx.y < 0.6) ? 1.0 - smoothstep(-0.7, 0.0, vWPos.y) * 0.5 : 0.0;
      float sSoot = texture2D(tA, vec2(sUV.x * 3.0, 0.2)).r;
      sAO *= mix(1.0, 0.05 + sSoot * 0.12, sBelow);
      float sGlowB = sBelow > 0.0 ? smoothstep(-0.5, -1.6, vWPos.y) * (0.5 + sSoot * 0.6) : 0.0;
      diffuseColor.rgb = sAlb.rgb * uTint * mix(1.0, 0.42, sWet) * sAO ${kind === 'conc' ? '* mix(0.75, 1.05, sNrm.a)' : ''};
      float sRough = mix(mix(sAlb.a, 0.035, sWet), 0.85, sBelow);
      `.replace('H_', H.toFixed(1));
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\n' + COLOR)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.22, 0.03) * sGlowB * sGlowB * 0.9;')
        .replace('#include <metalnessmap_fragment>', `float metalnessFactor = ${isSteel ? 'sNrm.a * 0.9 * (1.0 - sWet)' : isPaint ? '0.35' : '0.0'} * (1.0 - sBelow * 0.9);`)
        .replace('#include <normal_fragment_maps>', /* glsl */`
          vec3 sTn = ${isPaint ? 'vec3(0.0, 0.0, 1.0)' : 'sNrm.xyz * 2.0 - 1.0'};
          sTn.xy *= uBump * (1.0 - sWet * 0.9);
          vec3 sNw = normalize(sT * sTn.x + sB * sTn.y + sN * max(sTn.z, 0.1));
          normal = normalize((viewMatrix * vec4(sNw, 0.0)).xyz);`);
    },
  });
  return mat;
}

function hazardMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.2 });
  foundryMaterial(mat, {
    key: 'hazard',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
        float hz = step(0.5, fract((vWPos.x + vWPos.z + vWPos.y) * 1.6));
        float wear = fract(sin(dot(floor(vWPos.xz * 5.0 + vWPos.y * 3.0), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = mix(vec3(0.018), vec3(0.34, 0.2, 0.025) * (0.6 + 0.4 * wear), hz);`);
    },
  });
  return mat;
}

// unlit glow (lamps, pad rings, warning lights) with HDR strength in vertex colour
function emitMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime },
    vertexShader: /* glsl */`
      attribute vec3 color; varying vec3 vC; varying vec3 vP;
      void main() { vC = color; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec3 vC; varying vec3 vP;
      void main() { gl_FragColor = vec4(vC, 1.0); }`,
  });
}

function slagMaterial(T) {
  return new THREE.ShaderMaterial({
    uniforms: { tSlag: { value: T.slag }, uTime: U.uTime, uChan: U.uChan, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } },
    fog: true,
    vertexShader: /* glsl */`
      varying vec3 vP; varying float vFogDepth;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xyz; vec4 mv = viewMatrix * wp; vFogDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tSlag; uniform float uTime, uChan; uniform vec3 fogColor; uniform float fogDensity;
      varying vec3 vP; varying float vFogDepth;
      void main() {
        vec2 p = vP.xz;
        bool chan = (abs(p.x) > 4.9 || abs(p.y) > 4.9);
        // channels flow toward the pit, the pit churns slowly
        vec2 flow = chan ? -sign(p) * step(abs(p.yx), vec2(2.0)) : vec2(0.0);
        float t = uTime;
        vec2 uv1 = p / 7.0 + flow * t * 0.08 + vec2(sin(t * 0.13), cos(t * 0.11)) * 0.15;
        vec2 uv2 = p / 4.3 + flow * t * 0.13 - vec2(cos(t * 0.09), sin(t * 0.07)) * 0.2;
        vec4 a = texture2D(tSlag, uv1);
        vec4 b = texture2D(tSlag, uv2 + a.xy * 0.06);
        float crust = smoothstep(0.05, 0.45, a.x) * smoothstep(0.0, 0.35, b.w);  // 1 inside crust plates, 0 on cracks
        float heat = 0.55 + 0.45 * sin(t * 0.8 + a.z * 6.28 + b.y * 3.0);
        float molten = 1.0 - crust;
        vec3 crustC = mix(vec3(0.03, 0.012, 0.01), vec3(0.32, 0.05, 0.012), b.z * heat * (1.0 - crust * 0.6));
        vec3 hot = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.62, 0.22), heat * b.z);
        vec3 col = mix(crustC, hot * (1.4 + 1.6 * heat), pow(molten, 2.2));
        // the pit core is hotter
        float core = 1.0 - smoothstep(0.0, 6.0, length(p));
        col += vec3(1.0, 0.3, 0.05) * core * 0.35 * (0.6 + 0.4 * heat) * (1.0 - crust * 0.7);
        if (chan) col *= mix(0.15, 1.0, uChan);
        float fog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        gl_FragColor = vec4(mix(col, fogColor, fog * 0.6), 1.0);
      }`,
  });
}

function glassMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x0a1520, roughness: 0.08, metalness: 0.9, transparent: true, opacity: 0.22, depthWrite: false });
  foundryMaterial(m, { key: 'glass' });
  return m;
}

// ---------- geometry helpers ----------
class Bucket {
  constructor() { this.geos = []; }
  box(x0, y0, z0, x1, y1, z1) {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.geos.push(g);
  }
  add(g) { this.geos.push(g); }
  build() {
    const gs = this.geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k); return n; });
    const m = mergeGeometries(gs, false);
    m.computeBoundingSphere();
    return m;
  }
}

class EmitBucket {
  constructor() { this.pos = []; this.col = []; }
  box(x0, y0, z0, x1, y1, z1, r, g, b) {
    const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
    geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.col.push(r, g, b); }
  }
  geo(geo, r, g, b, m) {
    const n = (geo.index ? geo.toNonIndexed() : geo).clone();
    if (m) n.applyMatrix4(m);
    const p = n.attributes.position;
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.col.push(r, g, b); }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

export function withParams(im) {
  im.geometry.setAttribute('iParams', new THREE.InstancedBufferAttribute(new Float32Array(im.count * 4), 4));
  return im;
}

export class ArenaView {
  constructor(view, world, T, kitMat) {
    this.view = view; this.world = world; this.T = T; this.kitMat = kitMat;
    this.group = new THREE.Group();
    this.tmpM = new THREE.Matrix4(); this.tmpQ = new THREE.Quaternion(); this.tmpP = new THREE.Vector3(); this.tmpS = new THREE.Vector3(1, 1, 1);
  }

  build() {
    const T = this.T;
    const conc = new Bucket(), steel = new Bucket(), paint = new Bucket(), hazard = new Bucket(), glass = new Bucket(), slag = new Bucket();
    const kit = new KitBuilder();
    const emit = new EmitBucket();

    // ----- floor slabs (same footprint as the collision floor) -----
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const a = (v0, v1, s) => (s > 0 ? [v0, v1] : [-v1, -v0]);
      const [ax0, ax1] = a(CH, H, sx), [az0, az1] = a(PIT, H, sz);
      conc.box(ax0, -2.6, az0, ax1, 0, az1);
      const [bx0, bx1] = a(PIT, H, sx), [bz0, bz1] = a(CH, PIT, sz);
      conc.box(bx0, -2.6, bz0, bx1, 0, bz1);
    }
    // steel ring around the pit
    const R2 = 7.6;
    for (const s of [-1, 1]) {
      steel.box(-R2, 0, s > 0 ? PIT : -R2, -CH, 0.025, s > 0 ? R2 : -PIT);
      steel.box(CH, 0, s > 0 ? PIT : -R2, R2, 0.025, s > 0 ? R2 : -PIT);
      steel.box(s > 0 ? PIT : -R2, 0, -PIT, s > 0 ? R2 : -PIT, 0.025, -CH);
      steel.box(s > 0 ? PIT : -R2, 0, CH, s > 0 ? R2 : -PIT, 0.025, PIT);
    }
    // pit lip: a heavy steel edge with hazard paint
    for (const s of [-1, 1]) {
      hazard.box(-PIT, -0.2, s * PIT - 0.12, -CH, 0.04, s * PIT + 0.12);
      hazard.box(CH, -0.2, s * PIT - 0.12, PIT, 0.04, s * PIT + 0.12);
      hazard.box(s * PIT - 0.12, -0.2, -PIT, s * PIT + 0.12, 0.04, -CH);
      hazard.box(s * PIT - 0.12, -0.2, CH, s * PIT + 0.12, 0.04, PIT);
    }
    // channel edges: steel lips along the trenches
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) {
        steel.box(s > 0 ? PIT : -H, -0.9, e * CH - 0.08, s > 0 ? H : -PIT, 0.03, e * CH + 0.08);
        steel.box(e * CH - 0.08, -0.9, s > 0 ? PIT : -H, e * CH + 0.08, 0.03, s > 0 ? H : -PIT);
      }
    }
    // slag surfaces
    const sp = new THREE.PlaneGeometry(PIT * 2, PIT * 2, 1, 1); sp.rotateX(-Math.PI / 2); sp.translate(0, SLAG_PIT_Y, 0); slag.add(sp);
    for (const [x, z, w, d] of [[(PIT + H) / 2, 0, H - PIT, CH * 2], [-(PIT + H) / 2, 0, H - PIT, CH * 2], [0, (PIT + H) / 2, CH * 2, H - PIT], [0, -(PIT + H) / 2, CH * 2, H - PIT]]) {
      const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate(x, SLAG_CH_Y, z); slag.add(g);
    }

    // ----- walls: flush base, recessed bays between pilasters, flush cornice -----
    const bay = 5.5;
    const wallFace = (axis, s) => {
      // axis 'x': wall at x = s*H spanning z; axis 'z': wall at z = s*H spanning x
      const W = (a0, a1, y0, y1, d0, d1) => {
        if (axis === 'x') { const x0 = s > 0 ? H + d0 : -H - d1, x1 = s > 0 ? H + d1 : -H - d0; conc.box(x0, y0, a0, x1, y1, a1); }
        else { const z0 = s > 0 ? H + d0 : -H - d1, z1 = s > 0 ? H + d1 : -H - d0; conc.box(a0, y0, z0, a1, y1, z1); }
      };
      const north = axis === 'z' && s < 0;
      // back plane (the north wall keeps a hole for the window)
      if (!north) W(-H, H, -2.6, WALL_H, 0.6, 1.4);
      else { W(-H, H, -2.6, 6.8, 0.6, 1.4); W(-H, H, 15.0, WALL_H, 0.6, 1.4); W(-H, -16.4, 6.8, 15.0, 0.6, 1.4); W(16.4, H, 6.8, 15.0, 0.6, 1.4); }
      // base and cornice (flush)
      W(-H, H, -2.6, 1.0, 0, 0.6);
      W(-H, H, WALL_H - 1.6, WALL_H, 0, 0.6);
      if (!north) W(-H, H, BALC_Y - 0.6, BALC_Y + 0.4, 0, 0.6);
      // pilasters
      for (let a = -H; a <= H + 0.01; a += bay) {
        if (north && Math.abs(a) < 16.5 && a !== -16.5) { W(a - 0.4, a + 0.4, -2.6, 6.8, 0, 0.6); continue; }
        W(a - 0.7, a + 0.7, -2.6, WALL_H, 0, 0.6);
      }
      if (north) {
        // under the window: a deep sill; around it: solid concrete
        W(-H, H, -2.6, 6.8, 0, 0.6);
        W(-H, -16.4, -2.6, WALL_H, 0, 0.6);
        W(16.4, H, -2.6, WALL_H, 0, 0.6);
        W(-16.4, 16.4, 15.0, WALL_H, 0, 0.6);
      }
      // painted steel panels in the bays (below and above the balcony)
      if (!north) {
        for (let a = -H; a < H - 0.1; a += bay) {
          const a0 = a + 0.7, a1 = a + bay - 0.7;
          if (axis === 'x') {
            const x = s > 0 ? H + 0.45 : -H - 0.55;
            paint.box(x, 1.2, a0 + 0.1, x + 0.1, BALC_Y - 0.8, a1 - 0.1);
            paint.box(x, BALC_Y + 0.6, a0 + 0.1, x + 0.1, WALL_H - 1.8, a1 - 0.1);
          } else {
            const z = s > 0 ? H + 0.45 : -H - 0.55;
            paint.box(a0 + 0.1, 1.2, z, a1 - 0.1, BALC_Y - 0.8, z + 0.1);
            paint.box(a0 + 0.1, BALC_Y + 0.6, z, a1 - 0.1, WALL_H - 1.8, z + 0.1);
          }
        }
      }
    };
    wallFace('x', 1); wallFace('x', -1); wallFace('z', 1); wallFace('z', -1);

    // ----- ceiling: slab with a square well, coffer beams, a round turbine shaft -----
    const CY = WALL_H, HW = 6.8;
    conc.box(-H - 1.4, CY, -H - 1.4, H + 1.4, CY + 1.5, -HW);
    conc.box(-H - 1.4, CY, HW, H + 1.4, CY + 1.5, H + 1.4);
    conc.box(-H - 1.4, CY, -HW, -HW, CY + 1.5, HW);
    conc.box(HW, CY, -HW, H + 1.4, CY + 1.5, HW);
    for (let a = -H + bay; a < H - 0.1; a += bay) {
      if (Math.abs(a) < HW + 0.5) continue;
      conc.box(a - 0.35, CY - 0.9, -H, a + 0.35, CY, H);
      conc.box(-H, CY - 0.9, a - 0.35, H, CY, a + 0.35);
    }
    // well rim beams
    conc.box(-HW - 0.6, CY - 1.2, -HW - 0.6, HW + 0.6, CY, -HW);
    conc.box(-HW - 0.6, CY - 1.2, HW, HW + 0.6, CY, HW + 0.6);
    conc.box(-HW - 0.6, CY - 1.2, -HW, -HW, CY, HW);
    conc.box(HW, CY - 1.2, -HW, HW + 0.6, CY, HW);
    // the shaft (inside faces) and the corner fill between the square well and the round shaft
    const shaft = lathe([[6.4, CY + 7], [6.4, CY - 0.0]], 40);
    conc.add(shaft);
    for (let k = 0; k < 4; k++) {
      // corner wedges: a ring segment from radius 6.4 to the square
      const ring = new THREE.RingGeometry(6.4, 9.6, 10, 1, k * Math.PI / 2, Math.PI / 2);
      ring.rotateX(Math.PI / 2); ring.translate(0, CY + 0.02, 0);
      const pos = ring.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z);
        if (r > 6.5) { const m = Math.max(Math.abs(x), Math.abs(z)); const k2 = HW / m; pos.setXYZ(i, x * k2, CY + 0.02, z * k2); }
      }
      ring.computeVertexNormals();
      conc.add(ring);
    }

    // ----- balconies (steel walkways on a ring) -----
    const by0 = BALC_Y - 0.5, by1 = BALC_Y;
    steel.box(BALC_IN, by0, -H, H, by1, H);
    steel.box(-H, by0, -H, -BALC_IN, by1, H);
    steel.box(-BALC_IN, by0, BALC_IN, BALC_IN, by1, H);
    steel.box(-BALC_IN, by0, -H, BALC_IN, by1, -BALC_IN);
    // hazard edges along the balcony lips
    const he = 0.16;
    hazard.box(BALC_IN - 0.02, by0 - 0.25, -BALC_IN, BALC_IN + he, by1 + 0.02, BALC_IN);
    hazard.box(-BALC_IN - he, by0 - 0.25, -BALC_IN, -BALC_IN + 0.02, by1 + 0.02, BALC_IN);
    hazard.box(-BALC_IN, by0 - 0.25, BALC_IN - 0.02, BALC_IN, by1 + 0.02, BALC_IN + he);
    hazard.box(-BALC_IN, by0 - 0.25, -BALC_IN - he, BALC_IN, by1 + 0.02, -BALC_IN + 0.02);
    // brackets under the balconies
    const bracket = bevelBox(0.35, 0.5, 5.4, 0.05);
    for (let a = -H + bay; a < H - 0.1; a += bay) {
      for (const s of [-1, 1]) {
        kit.add(bracket, 0, { p: [s * 19.9, BALC_Y - 2.2, a], r: [s * 0.62, Math.PI / 2, 0], order: 'YXZ' });
        kit.add(bracket, 0, { p: [a, BALC_Y - 2.2, s * 19.9], r: [-s * 0.62, 0, 0] });
      }
    }

    // ----- the window: mullions and glass -----
    const WZ = -H - 0.3;
    const mullV = bevelBox(0.36, 8.4, 0.5, 0.05), mullH = bevelBox(32.4, 0.3, 0.45, 0.05);
    for (let x = -16; x <= 16.01; x += 4) kit.add(mullV, 2, { p: [x, 10.9, WZ] });
    for (const y of [6.8, 9.5, 12.2, 15.0]) kit.add(mullH, 2, { p: [0, y, WZ] });
    const gl = new THREE.PlaneGeometry(32, 8.2); gl.translate(0, 10.9, WZ - 0.05);
    glass.add(gl);
    // sill with hazard trim
    hazard.box(-16.4, 6.55, -H - 0.6, 16.4, 6.8, -H + 0.05);

    // ----- hatches where machines come in -----
    const hatchFrame = (x, y, z, axis) => {
      const s = axis === 'x' ? Math.sign(x) : Math.sign(z);
      const r = axis === 'x' ? [0, s > 0 ? -Math.PI / 2 : Math.PI / 2, 0] : [0, s > 0 ? Math.PI : 0, 0];
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(1, 1, 1));
      kit.add(bevelBox(0.4, 3.4, 0.5, 0.06), 3, { p: [-1.75, 1.7, 0.1], m });
      kit.add(bevelBox(0.4, 3.4, 0.5, 0.06), 3, { p: [1.75, 1.7, 0.1], m });
      kit.add(bevelBox(3.9, 0.45, 0.5, 0.06), 3, { p: [0, 3.55, 0.1], m });
      kit.add(bevelBox(3.1, 3.2, 0.2, 0.04), 2, { p: [0, 1.6, -0.25], m });
      // door ribs
      for (let k = 0; k < 5; k++) kit.add(bevelBox(3.0, 0.12, 0.12, 0.03), 0, { p: [0, 0.4 + k * 0.62, -0.1], m });
      const lamp = new THREE.BoxGeometry(0.9, 0.16, 0.1); lamp.translate(0, 3.95, 0.25);
      emit.geo(lamp, 3.0, 0.7, 0.18, m);
    };
    for (const s of [-1, 1]) {
      hatchFrame(s * H, 0, -9, 'x'); hatchFrame(s * H, 0, 9, 'x');
      hatchFrame(s * H, BALC_Y, -14, 'x'); hatchFrame(s * H, BALC_Y, 14, 'x');
      hatchFrame(-10, BALC_Y, s * H, 'z'); hatchFrame(10, BALC_Y, s * H, 'z');
    }
    hatchFrame(-9, 0, H, 'z'); hatchFrame(9, 0, H, 'z');

    // ----- jump pads -----
    for (const p of this.world.pads) {
      kit.add(chamferCyl(1.45, 0.16, 28, 0.04), 2, { p: [p.x, 0.02, p.z] }, { cyl: true });
      kit.add(chamferCyl(1.0, 0.1, 28, 0.03), 1, { p: [p.x, 0.12, p.z] }, { cyl: true });
      const ring = new THREE.RingGeometry(1.08, 1.3, 32); ring.rotateX(-Math.PI / 2); ring.translate(p.x, 0.12, p.z);
      emit.geo(ring, 0.5, 1.6, 4.0);
      for (let k = 0; k < 3; k++) {
        const chev = new THREE.RingGeometry(0.3 + k * 0.22, 0.38 + k * 0.22, 24, 1, 0, Math.PI * 2); chev.rotateX(-Math.PI / 2); chev.translate(p.x, 0.175, p.z);
        emit.geo(chev, 0.25, 0.8, 2.0);
      }
    }

    // ----- pipes and the gantry crane -----
    const pipe = chamferCyl(0.28, 44, 14, 0.02);
    for (const s of [-1, 1]) {
      kit.add(pipe, 0, { p: [s * (H - 0.35), 9.6, 0], r: [Math.PI / 2, 0, 0] }, { cyl: true });
      kit.add(pipe, 13, { p: [s * (H - 0.35), 10.4, 0], r: [Math.PI / 2, 0, 0] }, { cyl: true });
      kit.add(pipe, 0, { p: [0, 9.6, H - 0.35], r: [0, 0, Math.PI / 2] }, { cyl: true });
    }
    for (const s of [-1, 1]) kit.add(bevelBox(44, 0.7, 0.6, 0.06), 3, { p: [0, WALL_H - 1.3, s * 12] });
    kit.add(bevelBox(0.9, 0.9, 24.5, 0.08), 3, { p: [-11, WALL_H - 2.0, 0] });
    kit.add(bevelBox(1.6, 1.0, 1.4, 0.08), 2, { p: [-11, WALL_H - 2.9, 4] });
    const chain = chamferCyl(0.06, 6.5, 6, 0.01);
    kit.add(chain, 1, { p: [-11.2, WALL_H - 6.6, 4] }); kit.add(chain, 1, { p: [-10.8, WALL_H - 6.6, 4] });
    kit.add(bevelBox(0.8, 0.5, 0.8, 0.06), 3, { p: [-11, WALL_H - 10.0, 4] });

    // ----- ceiling lamps in the coffers -----
    for (let x = -H + bay * 0.5; x < H; x += bay) for (let z = -H + bay * 0.5; z < H; z += bay) {
      if (Math.abs(x) < 9 && Math.abs(z) < 9) continue;
      kit.add(bevelBox(1.6, 0.25, 0.6, 0.05), 2, { p: [x, CY - 0.2, z] });
      emit.box(x - 0.7, CY - 0.34, z - 0.2, x + 0.7, CY - 0.32, z + 0.2, 1.6, 2.2, 3.0);
    }
    // glowing guide strips on the floor near the pit corners (cold)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      emit.box(sx * 7.75 - 0.05, 0.03, sz * 3 - 1.5, sx * 7.75 + 0.05, 0.05, sz * 3 + 1.5, 0.3, 1.0, 2.4);
      emit.box(sz * 3 - 1.5, 0.03, sx * 7.75 - 0.05, sz * 3 + 1.5, 0.05, sx * 7.75 + 0.05, 0.3, 1.0, 2.4);
    }

    // ----- shaft: a collar and the fan above it -----
    kit.add(lathe([[6.4, CY - 0.6], [7.0, CY - 0.6], [7.0, CY + 0.1], [6.4, CY + 0.1]], 48), 0, {}, { cyl: true });
    this.fan = this.buildFan();

    // ----- meshes -----
    const add = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.matrixAutoUpdate = false; m.updateMatrix(); this.group.add(m); return m; };
    this.mConc = add(conc.build(), surfaceMaterial(T, 'conc'), 'concrete');
    this.mSteel = add(steel.build(), surfaceMaterial(T, 'steel'), 'steel');
    this.mPaint = add(paint.build(), surfaceMaterial(T, 'paint'), 'paint');
    this.mHaz = add(hazard.build(), hazardMaterial(), 'hazard');
    this.mKit = add(kit.build(), this.kitMat, 'kit');
    this.mEmit = add(emit.build(), emitMaterial(), 'emit');
    this.mSlag = add(slag.build(), slagMaterial(T), 'slag');
    this.mGlass = add(glass.build(), glassMaterial(), 'glass');
    this.mGlass.renderOrder = 5;

    this.buildMovers();
    this.view.scene.add(this.group);
  }

  buildFan() {
    const kb = new KitBuilder();
    kb.add(chamferCyl(1.1, 0.9, 20, 0.08), 2, {}, { cyl: true });
    kb.add(chamferCyl(0.5, 1.3, 12, 0.05), 1, {}, { cyl: true });
    const blade = bevelBox(4.9, 0.12, 1.25, 0.03);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2;
      kb.add(blade, 0, { p: [Math.cos(a) * 3.6, 0, -Math.sin(a) * 3.6], r: [0.38, a, 0], order: 'YXZ' });
    }
    kb.add(lathe([[6.25, -0.5], [6.4, -0.5], [6.4, 0.5], [6.25, 0.5]], 48), 2, {}, { cyl: true });
    // struts
    for (let i = 0; i < 3; i++) kb.add(bevelBox(12.6, 0.3, 0.3, 0.04), 2, { p: [0, 0.55, 0], r: [0, i * Math.PI / 3, 0] });
    const m = new THREE.Mesh(kb.build(), this.kitMat);
    m.position.set(0, WALL_H + 2.6, 0);
    this.group.add(m);
    // sky disc above the fan: the star's glare
    const discMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy / 6.4; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; void main() { float d = length(vP); gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (0.12 + 1.1 * exp(-d * d * 5.0)), 1.0); }',
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(6.4, 40), discMat);
    disc.rotation.x = Math.PI / 2; disc.position.set(0, WALL_H + 6.8, 0);
    this.group.add(disc);
    return m;
  }

  buildMovers() {
    const kb = new KitBuilder();
    const w = PISTON_HALF * 2;
    const colH = 7;
    kb.add(bevelBox(w, colH, w, 0.08), 2, { p: [0, -colH / 2, 0] });
    kb.add(bevelBox(w + 0.06, 0.16, w + 0.06, 0.04), 3, { p: [0, -0.18, 0] });
    for (const y of [-0.9, -2.2, -3.5]) kb.add(bevelBox(w + 0.1, 0.22, w + 0.1, 0.05), 0, { p: [0, y, 0] });
    kb.add(bevelBox(w - 0.3, 0.1, w - 0.3, 0.04), 2, { p: [0, 0.0, 0] });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      kb.add(bevelBox(0.18, colH - 1.2, 0.12, 0.03), 6, { p: [Math.sin(a) * (w / 2 + 0.03), -colH / 2 - 0.4, Math.cos(a) * (w / 2 + 0.03)], r: [0, a, 0] });
      kb.add(bevelBox(w * 0.7, 0.14, 0.1, 0.03), 1, { p: [Math.sin(a) * (w / 2 + 0.03), -1.4, Math.cos(a) * (w / 2 + 0.03)], r: [0, a, 0] });
    }
    // corner bolts on the top plate
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) kb.add(chamferCyl(0.12, 0.1, 8, 0.02), 1, { p: [sx * (w / 2 - 0.35), 0.03, sz * (w / 2 - 0.35)] }, { cyl: true });
    this.pistons = withParams(new THREE.InstancedMesh(kb.build(), this.kitMat, 8));
    this.pistons.frustumCulled = false;
    this.group.add(this.pistons);

    // bridges: a catwalk with girders, along +X from 0 to L
    const L = BALC_IN - 2.2 + 0.4;
    const bb = new KitBuilder();
    bb.add(bevelBox(L, 0.14, 2.7, 0.03), 2, { p: [L / 2, -0.07, 0] });
    for (const s of [-1, 1]) {
      bb.add(bevelBox(L, 0.42, 0.16, 0.04), 0, { p: [L / 2, -0.32, s * 1.3] });
      bb.add(bevelBox(L, 0.06, 0.1, 0.02), 3, { p: [L / 2, -0.05, s * 1.36] });
    }
    for (let x = 0.6; x < L; x += 1.2) bb.add(bevelBox(0.1, 0.32, 2.5, 0.02), 1, { p: [x, -0.3, 0] });
    this.bridgeL = L;
    this.bridges = withParams(new THREE.InstancedMesh(bb.build(), this.kitMat, 4));
    this.bridges.frustumCulled = false;
    this.group.add(this.bridges);
    const hb = new KitBuilder();
    hb.add(bevelBox(4.4, 0.5, 4.4, 0.06), 2, { p: [0, -0.25, 0] });
    hb.add(bevelBox(4.5, 0.12, 4.5, 0.04), 3, { p: [0, -0.06, 0] });
    hb.add(chamferCyl(1.0, 0.06, 24, 0.02), 6, { p: [0, 0.0, 0] }, { cyl: true });
    this.hub = new THREE.Mesh(hb.build(), this.kitMat);
    this.group.add(this.hub);

    // grates: bars over the channels, length along +X
    const gl = H - PIT;
    const gb = new KitBuilder();
    for (let z = -CH + 0.12; z < CH; z += 0.3) gb.add(bevelBox(gl, 0.22, 0.07, 0.02), 2, { p: [gl / 2, -0.11, z] }, { edgeConst: 0.65 });
    for (let x = 0.5; x < gl; x += 2.0) gb.add(bevelBox(0.12, 0.26, CH * 2, 0.02), 0, { p: [x, -0.14, 0] });
    this.grates = withParams(new THREE.InstancedMesh(gb.build(), this.kitMat, 4));
    this.grates.frustumCulled = false;
    this.group.add(this.grates);
    this.update(0);
  }

  update(time) {
    const w = this.world, M = this.tmpM, Q = this.tmpQ, P = this.tmpP, S = this.tmpS;
    S.set(1, 1, 1);
    for (let i = 0; i < 8; i++) {
      const b = w.pistons[i];
      P.set((b.x0 + b.x1) / 2, b.y1, (b.z0 + b.z1) / 2); Q.identity();
      M.compose(P, Q, S); this.pistons.setMatrixAt(i, M);
    }
    this.pistons.instanceMatrix.needsUpdate = true;
    const bo = w.bridgeOut;
    for (let i = 0; i < 4; i++) {
      const br = w.bridges[i];
      const ang = br.ax > 0 ? Math.PI : br.ax < 0 ? 0 : br.az > 0 ? Math.PI / 2 : -Math.PI / 2;
      // retracted bridges slide back under the balcony
      const ext = 2.2 + (BALC_IN - 2.2) * (1 - bo);
      const sink = (1 - bo) * 0.62;
      const dx = br.ax || 0, dz = br.az || 0;
      P.set(dx * (ext - 0.2), BALC_Y - sink, dz * (ext - 0.2));
      Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      M.compose(P, Q, S); this.bridges.setMatrixAt(i, M);
    }
    this.bridges.instanceMatrix.needsUpdate = true;
    this.bridges.visible = bo > 0.002;
    const hs = Math.max(0.001, bo);
    this.hub.visible = bo > 0.01;
    this.hub.position.set(0, BALC_Y - (1 - bo) * 3, 0);
    this.hub.scale.set(hs, 1, hs);
    for (let i = 0; i < 4; i++) {
      const g = w.grates[i];
      const ang = i === 0 ? 0 : i === 1 ? Math.PI : i === 2 ? -Math.PI / 2 : Math.PI / 2;
      const x = i === 0 ? PIT : i === 1 ? -PIT : 0, z = i === 2 ? PIT : i === 3 ? -PIT : 0;
      P.set(x, g.y1, z); Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      M.compose(P, Q, S); this.grates.setMatrixAt(i, M);
    }
    this.grates.instanceMatrix.needsUpdate = true;
    this.grates.visible = w.gratesOpen < 0.99;
    U.uChan.value = w.gratesOpen;
    if (this.fan) this.fan.rotation.y = -U.uFanRot.value;
  }
}
