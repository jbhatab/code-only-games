// The rainy night market around the stall: wet street, glowing neighbours, rain, lanterns and the cloth.

import * as THREE from 'three';
import { Sculpt, P, meshSculpt, mergeClay, clayMaterial } from './clay.js';
import * as L from './layout.js';
import { rng, clamp, damp } from './util.js';
import { pause } from './props.js';

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();

// ---------- glowing sprites: lanterns, windows, bulbs (they also become bokeh in the blur) ----------
class Glows {
  constructor(n) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new Float32Array(n * 4); // x y z size
    this.c = new Float32Array(n * 4); // r g b flicker
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(this.a, 4));
    g.setAttribute('aC', new THREE.InstancedBufferAttribute(this.c, 4));
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute vec4 aP; attribute vec4 aC; varying vec2 vUv; varying vec3 vC; uniform float uTime;
        void main() {
          vUv = position.xy;
          float fl = 1.0 + aC.w * (0.12 * sin(uTime * 13.0 + aP.x * 7.0) + 0.08 * sin(uTime * 23.0 + aP.z * 5.0));
          vC = aC.rgb * fl;
          vec4 mv = modelViewMatrix * vec4(aP.xyz, 1.0);
          mv.xy += position.xy * aP.w;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vC;
        void main() { float r = length(vUv); float a = exp(-r * r * 4.0) * (1.0 - smoothstep(0.85, 1.0, r)); gl_FragColor = vec4(vC * a, 0.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.n = 0; this.max = n;
  }
  add(x, y, z, size, col, flick = 1) {
    const i = this.n++;
    this.a.set([x, y, z, size], i * 4);
    this.c.set([col[0], col[1], col[2], flick], i * 4);
    this.mesh.geometry.instanceCount = this.n;
    return i;
  }
  set(i, x, y, z, size, r, g, b) {
    const o = i * 4; this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = size;
    this.c[o] = r; this.c[o + 1] = g; this.c[o + 2] = b;
  }
  commit() { this.mesh.geometry.attributes.aP.needsUpdate = true; this.mesh.geometry.attributes.aC.needsUpdate = true; }
}

export class World {
  constructor(view) {
    this.view = view; this.sim = view.sim;
    this.time = 0;
    this.lanternOn = [1, 1, 1, 1, 1];
    this.lanternSwing = [0, 0, 0, 0, 0, 0, 0].map(() => ({ a: 0, v: 0 }));
    this.wind = 0;
  }

  async build(step) {
    const S = this.view.scene;
    this.ground = this.makeGround();
    S.add(this.ground);
    await step(0.52);
    const back = this.makeBackdrop();
    back.clay.name = 'backdrop'; back.glow.name = 'backglow';
    S.add(back.clay, back.glow);
    await step(0.56);
    this.glows = new Glows(260);
    S.add(this.glows.mesh);
    this.makeLanterns(S);
    await step(0.58);
    this.makeStreetLights();
    this.makeWalkers(S);
    this.rain = this.makeRain();
    S.add(this.rain);
    this.splash = this.makeSplashes();
    S.add(this.splash);
    this.noren = this.makeNoren();
    S.add(this.noren.mesh);
    await step(0.6);
  }

  // ---------- ground: wet clay cobbles with puddles and rain ripples ----------
  makeGround() {
    const g = new THREE.PlaneGeometry(60, 40, 1, 1);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, -8);
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, envMapIntensity: 1.6 });
    const u = { uTime: { value: 0 }, uRain: { value: 0.5 } };
    m.userData.uniforms = u;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vW; uniform float uTime; uniform float uRain; float gPud;
        float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }
        vec2 stones(vec2 p) { vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(gh(i + g), gh(i + g + 3.3)) * 0.8 + 0.1; float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
          return vec2(d1, d2 - d1); }
        // expanding rings where raindrops land
        float ripples(vec2 p, float t) { vec2 i = floor(p), f = fract(p); float h = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); float s = gh(i + g + 9.1); vec2 o = vec2(gh(i + g), gh(i + g + 1.7)); float ph = fract(t * (0.6 + 0.5 * s) + s * 7.0); float d = length(g + o - f); float ring = sin((d - ph * 0.9) * 40.0) * smoothstep(0.0, 0.08, ph * 0.9 - d + 0.08) * smoothstep(ph * 0.9 + 0.02, ph * 0.9 - 0.1, d); h += ring * (1.0 - ph); }
          return h; }`)
        .replace('#include <color_fragment>', `
          vec2 sp = vW.xz * 2.2;
          vec2 st = stones(sp);
          float grout = smoothstep(0.03, 0.09, st.y);
          float tone = gh(floor(sp + 0.5) + 2.0);
          vec3 c = mix(vec3(0.05, 0.05, 0.07), vec3(0.11, 0.10, 0.13) + tone * 0.04, grout);
          gPud = smoothstep(0.52, 0.62, gn(vW.xz * 0.35 + 3.0) * 0.7 + gn(vW.xz * 1.3) * 0.3);
          c = mix(c, vec3(0.03, 0.035, 0.06), gPud * 0.85);
          diffuseColor.rgb = c;`)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(mix(0.55, 0.28, grout), 0.04, gPud);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            float e = 0.004;
            float r0 = ripples(vW.xz * 3.0, uTime);
            float rx = ripples((vW.xz + vec2(e, 0.0)) * 3.0, uTime);
            float rz = ripples((vW.xz + vec2(0.0, e)) * 3.0, uTime);
            float bump = (1.0 - grout) * 0.4;
            vec3 nb = normalize(vec3(-(rx - r0) * 0.6 * uRain * (0.3 + gPud), 1.0, -(rz - r0) * 0.6 * uRain * (0.3 + gPud)) + vec3(0.0, 0.0, 0.0));
            nb.xz += (vec2(gn(vW.xz * 9.0), gn(vW.xz * 9.0 + 5.0)) - 0.5) * bump;
            normal = normalize((viewMatrix * vec4(normalize(nb), 0.0)).xyz);
          }`);
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.groundMat = m;
    return mesh;
  }

  // ---------- the market behind: soft shapes and lit openings ----------
  makeBackdrop() {
    const r = rng(21);
    const clayParts = [], glowParts = [];
    const stall = (cx, cz, w, h, roofCol, wallCol, lightCol, face) => {
      const s = new Sculpt({ warp: 0.05, warpF: 0.8, lump: 0.01, seed: (cx * 10) | 0 });
      s.add(P.box([cx, h / 2, cz], w / 2, h / 2, 0.5, 0.06), wallCol, 0.05);
      s.add(P.box([cx, h + 0.06, cz + face * 0.25], w / 2 + 0.25, 0.07, 0.85, 0.06, [0, face * 0.2, 0]), roofCol, 0.06);
      s.sub(P.box([cx, h * 0.55, cz + face * 0.5], w / 2 - 0.25, h * 0.3, 0.2, 0.05), 0.04);
      clayParts.push(meshSculpt(s, { cell: 0.25, floorY: 0 }));
      const gS = new Sculpt({ warp: 0.02, warpF: 1, lump: 0, seed: 3 });
      gS.add(P.box([cx, h * 0.55, cz + face * 0.38], w / 2 - 0.28, h * 0.28, 0.04, 0.03), lightCol, 0.01);
      glowParts.push(meshSculpt(gS, { cell: 0.14, floorY: -10 }));
      return h;
    };
    // across the street (the main view behind the customers)
    const across = [[-6.2, '#a8322a', '#3a2a30', '#ffb060'], [-3.4, '#2e5a6a', '#2a2a38', '#ffd090'], [-0.4, '#c88a2a', '#35283a', '#ff8a50'], [2.6, '#5a3a7a', '#2a2a36', '#ffc070'], [5.5, '#a8502a', '#302a2e', '#ffe0a0'], [8.4, '#3a6a4a', '#2a2a32', '#ffb070']];
    for (const [x, roof, wall, light] of across) stall(x + (r() - 0.5) * 0.5, -6.6 - r() * 0.8, 2.3 + r() * 0.5, 1.7 + r() * 0.5, roof, wall, light, 1);
    // neighbours on our side, seen on wide screens
    // (our side of the street stays open: the rain and the passing umbrellas frame the stall)
    // tall dark houses far back with lit windows
    const s = new Sculpt({ warp: 0.1, warpF: 0.4, lump: 0.02, seed: 77 });
    for (let i = 0; i < 9; i++) { const x = -12 + i * 3 + r() * 0.8, h = 4 + r() * 4; s.add(P.box([x, h / 2, -13 - r() * 2], 1.3 + r() * 0.4, h / 2, 1.2, 0.1), i % 2 ? '#1e1c2c' : '#24202e', 0.1); }
    clayParts.push(meshSculpt(s, { cell: 0.4, floorY: 0 }));
    const w = new Sculpt({ warp: 0.0, lump: 0, seed: 5 });
    for (let i = 0; i < 26; i++) { const x = -12 + r() * 24, y = 2 + r() * 5; w.add(P.box([x, y, -11.7 - r() * 0.5], 0.22, 0.28, 0.05, 0.03), r() < 0.5 ? '#ffc070' : '#ffe0b0', 0.01); }
    glowParts.push(meshSculpt(w, { cell: 0.09, floorY: -10 }));
    const clay = new THREE.Mesh(mergeClay(clayParts), clayMaterial({ rough: 0.7, print: 0 }));
    clay.receiveShadow = false;
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.1, 1.0, 0.9), fog: true });
    glowMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vColor.rgb;'); };
    const glow = new THREE.Mesh(mergeClay(glowParts), glowMat);
    this.acrossGlowX = across.map((a) => a[0]);
    return { clay, glow };
  }

  // ---------- lanterns: five for reputation along the roof, two big ones at the corners ----------
  makeLanterns(S) {
    const sPaper = new Sculpt({ warp: 0.004, warpF: 6, lump: 0.001, seed: 89 });
    sPaper.add(P.ellipsoid([0, 0, 0], 0.12, 0.15, 0.12), '#ffffff', 0.01);
    for (let i = -3; i <= 3; i++) sPaper.paint(P.torus([0, i * 0.038, 0], Math.sqrt(Math.max(0, 1 - (i * 0.038 / 0.15) ** 2)) * 0.12, 0.005), '#c8a080', 0.004);
    sPaper.paint(P.ellipsoid([0, 0, 0.12], 0.05, 0.06, 0.02), '#6a2a1a', 0.01);
    const paper = meshSculpt(sPaper, { cell: 0.018, floorY: -1 });
    const sCap = new Sculpt({ warp: 0.002, warpF: 6, lump: 0.001, seed: 91 });
    sCap.add(P.cyl([0, 0.155, 0], 0.055, 0.018, 0.008), '#2a1d18', 0.01);
    sCap.add(P.cyl([0, -0.155, 0], 0.055, 0.018, 0.008), '#2a1d18', 0.01);
    sCap.add(P.capsule([0, 0.17, 0], [0, 0.42, 0], 0.006), '#2a1d18', 0.004);
    sCap.add(P.capsule([0, -0.17, 0], [0, -0.26, 0], 0.012), '#c8402c', 0.004);
    const caps = meshSculpt(sCap, { cell: 0.016, floorY: -1 });
    const paperMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0xffffff });
    paperMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vColor.rgb;'); };
    this.paperIM = new THREE.InstancedMesh(paper, paperMat, 7);
    this.capIM = new THREE.InstancedMesh(caps, this.view.clay, 7);
    for (const im of [this.paperIM, this.capIM]) { im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); S.add(im); }
    this.capIM.castShadow = true;
    const col = new THREE.Color();
    for (let i = 0; i < 7; i++) { this.paperIM.setColorAt(i, col.setRGB(1.7, 1.2, 0.77)); this.capIM.setColorAt(i, col.setRGB(1, 1, 1)); }
    this.lanternPos = [];
    for (let i = 0; i < 5; i++) this.lanternPos.push([-1.44 + i * 0.72, 2.94, -0.04, 0.8]);
    this.lanternPos.push([-2.3, 2.66, -0.3, 1.3], [2.3, 2.66, -0.3, 1.3]);
    this.lanternGlow = [];
    for (let i = 0; i < 7; i++) { const p = this.lanternPos[i]; this.lanternGlow.push(this.glows.add(p[0], p[1] - 0.25, p[2], 0.55 * p[3], [1.6, 0.6, 0.18], 1)); }
  }

  makeStreetLights() {
    const G = this.glows;
    const r = rng(8);
    // strings of bulbs across the street, sagging
    for (let s = 0; s < 3; s++) {
      const z = -3.6 - s * 1.6, x0 = -9, x1 = 9, y0 = 3.4 + s * 0.3;
      for (let i = 0; i <= 26; i++) {
        const k = i / 26, x = x0 + (x1 - x0) * k, y = y0 - Math.sin(k * Math.PI) * 0.7;
        const c = [[1.6, 0.9, 0.35], [1.4, 0.5, 0.25], [1.5, 1.2, 0.5], [0.45, 0.65, 1.1]][(i + s) % 4];
        G.add(x, y, z, 0.22, c, 1);
      }
    }
    // shop lights across the street become big soft bokeh
    for (const x of this.acrossGlowX) G.add(x, 1.0, -6.0, 1.4, [1.2, 0.6, 0.25], 0.3);
    for (let i = 0; i < 18; i++) G.add(-10 + r() * 20, 0.6 + r() * 3.2, -8 - r() * 4, 0.4 + r() * 0.6, r() < 0.7 ? [1.3, 0.7, 0.3] : [0.3, 0.42, 0.8], 0.4);
    // reflections of the lanterns smeared on the wet street
    this.reflect = [];
    for (let i = 0; i < 6; i++) this.reflect.push(G.add(this.acrossGlowX[i], 0.02, -5.0, 1.0, [0.5, 0.25, 0.1], 0.6));
  }

  // ---------- people passing by with umbrellas, out on the street ----------
  makeWalkers(S) {
    const s = new Sculpt({ warp: 0.02, warpF: 2, lump: 0.004, seed: 3 });
    s.add(P.cone([0, 0.0, 0], [0, 0.75, 0], 0.17, 0.14), '#ffffff', 0.05);
    s.add(P.sphere([0, 0.92, 0], 0.17), '#e7c09a', 0.05);
    s.add(P.capsule([0.12, 0.6, 0.05], [0.05, 1.3, 0.05], 0.018), '#2a1d18', 0.01);
    s.add(P.diff(P.ellipsoid([0.05, 1.26, 0.05], 0.5, 0.22, 0.5), P.box([0.05, 1.08, 0.05], 0.6, 0.18, 0.6)), '#ffffff', 0.03);
    s.add(P.sphere([0.05, 1.49, 0.05], 0.03), '#2a1d18', 0.01);
    const g = meshSculpt(s, { cell: 0.06, floorY: 0 });
    this.walkIM = new THREE.InstancedMesh(g, this.view.clay, 7);
    this.walkIM.frustumCulled = false;
    this.walkIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    S.add(this.walkIM);
    const cols = ['#c8402c', '#2e3f7a', '#e8c04a', '#3a7a5a', '#8a4a8a', '#d06a2a', '#5a8ac8'];
    const c = new THREE.Color();
    this.walkers = [];
    for (let i = 0; i < 7; i++) {
      const cc = new THREE.Color(cols[i]); c.setRGB(Math.sqrt(cc.r), Math.sqrt(cc.g), Math.sqrt(cc.b));
      this.walkIM.setColorAt(i, c);
      this.walkers.push({ x: -10 + i * 3.1, z: -3.5 - (i % 3) * 0.55, dir: i % 2 ? 1 : -1, sp: 0.5 + (i % 4) * 0.15, ph: i });
    }
  }

  // ---------- rain, animated on the GPU ----------
  makeRain() {
    const n = this.view.phone ? 700 : 1500;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const r = rng(33);
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      let x, z;
      do { x = -9 + r() * 18; z = -12 + r() * 14.5; } while (x > -2.45 && x < 2.45 && z > -1.75 && z < 2.4);
      a[i * 4] = x; a[i * 4 + 1] = z; a[i * 4 + 2] = r(); a[i * 4 + 3] = 0.8 + r() * 0.4;
    }
    g.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uRain: { value: 0.5 }, uCam: { value: new THREE.Vector3() } },
      vertexShader: `attribute vec4 aR; uniform float uTime; uniform float uRain; uniform vec3 uCam; varying float vA; varying float vY;
        void main() {
          float H = 6.0;
          float ph = fract(aR.z - uTime * 1.3 * aR.w);
          float y = ph * H;
          vec3 base = vec3(aR.x + 0.25 * ph, y, aR.y);
          float on = step(aR.z, uRain);
          vec3 toCam = normalize(vec3(uCam.x - base.x, 0.0, uCam.z - base.z));
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
          vec3 p = base + side * position.x * 0.012 + vec3(0.04, 1.0, 0.0) * position.y * 0.32;
          // under the roof the rain stops
          if (p.x > -2.5 && p.x < 2.5 && p.z > -1.8 && p.z < 2.4 && p.y < 3.2) on = 0.0;
          vA = on * (0.2 + 0.35 * position.y);
          vY = y;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying float vA; varying float vY; void main() { if (vA <= 0.001) discard; gl_FragColor = vec4(vec3(0.62, 0.7, 0.9) * vA * 1.4, vA); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    m.renderOrder = 7;
    this.rainMat = mat;
    return m;
  }

  makeSplashes() {
    const n = this.view.phone ? 120 : 240;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const r = rng(44);
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      let x, z;
      do { x = -8 + r() * 16; z = -9 + r() * 11; } while (x > -2.45 && x < 2.45 && z > -1.75);
      a.set([x, z, r(), 0.6 + r() * 0.8], i * 4);
    }
    g.setAttribute('aR', new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uRain: { value: 0.5 } },
      vertexShader: `attribute vec4 aR; uniform float uTime; varying vec2 vUv; varying float vPh; varying float vOn; uniform float uRain;
        void main() { float ph = fract(aR.z + uTime * aR.w); vPh = ph; vUv = position.xz; vOn = step(aR.z, uRain);
          vec3 p = vec3(aR.x, 0.01, aR.y) + vec3(position.x, 0.0, position.z) * (0.03 + ph * 0.12);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `varying vec2 vUv; varying float vPh; varying float vOn;
        void main() { float r = length(vUv); float ring = smoothstep(0.75, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r)); float a = ring * (1.0 - vPh) * 0.5 * vOn; gl_FragColor = vec4(vec3(0.7, 0.78, 0.95) * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    this.splashMat = mat;
    return m;
  }

  // ---------- the noren: indigo cloth panels, verlet cloth swaying in the wind ----------
  makeNoren() {
    const panels = 4, cols = 7, rows = 4;
    const W = 1.0, H = 0.2, x0 = -2.09, gap = 0.06, y0 = 2.62, z0 = -0.43;
    const n = panels * cols * rows;
    const p = new Float32Array(n * 3), o = new Float32Array(n * 3), rest = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const idx = [];
    let v = 0;
    for (let pi = 0; pi < panels; pi++) {
      const px = x0 + pi * (W + gap);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = px + (c / (cols - 1)) * W, y = y0 - (r / (rows - 1)) * H;
        p.set([x, y, z0], v * 3); o.set([x, y, z0], v * 3); rest.set([x, y, z0], v * 3);
        uv[v * 2] = (pi * (W + gap) + (c / (cols - 1)) * W) / (panels * (W + gap) - gap); uv[v * 2 + 1] = 1 - r / (rows - 1);
        if (r < rows - 1 && c < cols - 1) { const a = v, b = v + 1, cc = v + cols, d = v + cols + 1; idx.push(a, cc, b, b, cc, d); }
        v++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const tex = this.norenTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    return { mesh, p, o, rest, panels, cols, rows, W, H };
  }

  norenTexture() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 64;
    const x = c.getContext('2d');
    x.fillStyle = '#2b3b74'; x.fillRect(0, 0, 1024, 64);
    // woven texture
    const r = rng(12);
    for (let i = 0; i < 3000; i++) { x.fillStyle = i % 2 ? 'rgba(15,22,60,0.18)' : 'rgba(90,110,180,0.12)'; x.fillRect(r() * 1024, r() * 64, 3, 1); }
    // a dyed band near the hem
    x.fillStyle = '#f1e4c8'; x.fillRect(0, 54, 1024, 3);
    // on each panel a hand painted bowl with three wisps of steam in a ring
    x.strokeStyle = '#f1e4c8'; x.fillStyle = '#f1e4c8'; x.lineCap = 'round';
    for (let p = 0; p < 4; p++) {
      const cx = p * 256 + 128, cy = 28;
      x.lineWidth = 3.5;
      x.beginPath(); x.arc(cx, cy, 21, 0, Math.PI * 2); x.stroke();
      x.beginPath(); x.moveTo(cx - 13, cy + 1); x.quadraticCurveTo(cx, cy + 22, cx + 13, cy + 1); x.closePath(); x.fill();
      x.lineWidth = 2.5;
      for (const dx of [-6, 0, 6]) { x.beginPath(); x.moveTo(cx + dx, cy - 3); x.bezierCurveTo(cx + dx - 3, cy - 7, cx + dx + 3, cy - 10, cx + dx, cy - 15); x.stroke(); }
      // little wave marks either side
      x.lineWidth = 2.5;
      for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) { x.beginPath(); x.arc(cx + sx * (58 + k * 14), 34, 6, Math.PI, Math.PI * 2); x.stroke(); }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  tick(dt) {
    this.time += dt;
    const sim = this.sim;
    // wind gusts
    this.wind = 0.6 * Math.sin(this.time * 0.7) + 0.4 * Math.sin(this.time * 1.9 + 1) + (sim.rain - 0.5) * 0.5;
    // lanterns swing on their strings
    for (let i = 0; i < 7; i++) {
      const s = this.lanternSwing[i];
      s.v += (-s.a * 18 + this.wind * 0.6 * (i % 2 ? 1 : 0.8)) * dt;
      s.v *= Math.exp(-0.9 * dt);
      s.a += s.v * dt;
    }
    // reputation lanterns fade with the count
    for (let i = 0; i < 5; i++) this.lanternOn[i] = damp(this.lanternOn[i], i < sim.lanterns ? 1 : 0, 3, dt);
    for (const w of this.walkers) {
      w.x += w.dir * w.sp * dt;
      if (w.x > 11) w.x = -11; if (w.x < -11) w.x = 11;
      w.ph += dt * w.sp * 6;
    }
    this.clothTick(dt);
  }

  clothTick(dt) {
    const N = this.noren;
    const { p, o, rest, panels, cols, rows } = N;
    const dt2 = dt * dt;
    const t = this.time;
    const cs = this.sim.customers;
    for (let i = 0; i < p.length; i += 3) {
      const r = Math.floor(i / 3 / cols) % rows;
      if (r === 0) { p[i] = rest[i]; p[i + 1] = rest[i + 1]; p[i + 2] = rest[i + 2]; o[i] = p[i]; o[i + 1] = p[i + 1]; o[i + 2] = p[i + 2]; continue; }
      const vx = (p[i] - o[i]) * 0.97, vy = (p[i + 1] - o[i + 1]) * 0.97, vz = (p[i + 2] - o[i + 2]) * 0.97;
      o[i] = p[i]; o[i + 1] = p[i + 1]; o[i + 2] = p[i + 2];
      const wz = (this.wind * 1.4 + Math.sin(t * 3 + p[i] * 2) * 0.6) * 2.0;
      p[i] += vx; p[i + 1] += vy - 9 * dt2; p[i + 2] += vz + wz * dt2;
      // regulars brush through on their way in and out
      for (const c of cs) {
        if (!c.present || c.speed < 0.2) continue;
        const dx = p[i] - c.x, dz = p[i + 2] - c.z;
        if (dx * dx + dz * dz < 0.09) { p[i + 2] += (dz >= 0 ? 1 : -1) * 0.01; p[i] += dx * 0.05; }
      }
    }
    const segX = N.W / (cols - 1), segY = N.H / (rows - 1);
    for (let it = 0; it < 3; it++) {
      for (let pi = 0; pi < panels; pi++) {
        const base = pi * cols * rows;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const a = base + r * cols + c;
          if (c < cols - 1) link(p, a, a + 1, segX, r === 0);
          if (r < rows - 1) link(p, a, a + cols, segY, r === 0);
        }
      }
    }
  }

  onEvent(e) {
    if (e.type === 'lanternOut') { const i = e.x; if (this.lanternSwing[i]) this.lanternSwing[i].v += 2.5; }
  }

  sync(cam) {
    const sim = this.sim, t = this.time;
    this.groundMat.userData.uniforms.uTime.value = t;
    this.groundMat.userData.uniforms.uRain.value = sim.rain;
    this.rainMat.uniforms.uTime.value = t;
    this.rainMat.uniforms.uRain.value = 0.25 + sim.rain * 0.75;
    this.rainMat.uniforms.uCam.value.copy(cam.position);
    this.splashMat.uniforms.uTime.value = t;
    this.splashMat.uniforms.uRain.value = 0.2 + sim.rain * 0.8;
    this.glows.mesh.material.uniforms.uTime.value = t;
    // lanterns
    const col = new THREE.Color();
    for (let i = 0; i < 7; i++) {
      const p = this.lanternPos[i];
      const sw = this.lanternSwing[i].a;
      const on = i < 5 ? this.lanternOn[i] : 1;
      if (i < 5 && this.view.portrait) { this.paperIM.setMatrixAt(i, ZERO); this.capIM.setMatrixAt(i, ZERO); this.glows.set(this.lanternGlow[i], 0, -9, 0, 0, 0, 0, 0); continue; }
      const flick = 0.9 + 0.1 * Math.sin(t * 11 + i * 3) * Math.sin(t * 7.3 + i);
      _q.setFromEuler(_e.set(sw * 0.4, i * 0.7, sw));
      const s = p[3];
      _m.compose(_p.set(p[0] + Math.sin(sw) * 0.25 * s, p[1] - 0.25 * s, p[2]), _q, _s.setScalar(s));
      this.paperIM.setMatrixAt(i, _m);
      this.capIM.setMatrixAt(i, _m);
      const k = on * flick;
      this.paperIM.setColorAt(i, col.setRGB(Math.sqrt(0.08 + 3.2 * k), Math.sqrt(0.04 + 1.35 * k), Math.sqrt(0.03 + 0.5 * k)));
      const gi = this.lanternGlow[i];
      this.glows.set(gi, p[0] + Math.sin(sw) * 0.25 * s, p[1] - 0.25 * s, p[2] + 0.05, 0.62 * s * (0.4 + 0.6 * on), 1.5 * k, 0.6 * k, 0.18 * k);
    }
    this.paperIM.instanceMatrix.needsUpdate = true; this.capIM.instanceMatrix.needsUpdate = true;
    if (this.paperIM.instanceColor) this.paperIM.instanceColor.needsUpdate = true;
    // lamp lights follow how many lanterns are lit
    const lit = sim.lanterns / 5;
    this.view.lamps[0].intensity = 1.6 + 1.8 * lit;
    this.view.lamps[1].intensity = 1.6 + 1.8 * lit;
    // the street reflections stretch toward the camera
    for (let i = 0; i < this.reflect.length; i++) this.glows.set(this.reflect[i], this.acrossGlowX[i], 0.03, -5.2, 0.9 + 0.1 * Math.sin(t * 2 + i), 0.45, 0.22, 0.08);
    this.glows.commit();
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i];
      _q.setFromEuler(_e.set(0, w.dir > 0 ? Math.PI / 2 : -Math.PI / 2, Math.sin(w.ph) * 0.06));
      _m.compose(_p.set(w.x, Math.abs(Math.sin(w.ph)) * 0.04, w.z), _q, _s.setScalar(1.05));
      this.walkIM.setMatrixAt(i, _m);
    }
    this.walkIM.instanceMatrix.needsUpdate = true;
    // cloth
    const N = this.noren;
    N.mesh.geometry.attributes.position.needsUpdate = true;
    N.mesh.geometry.computeVertexNormals();
    void clamp;
  }
}

function link(p, a, b, L0, pinA) {
  const i = a * 3, j = b * 3;
  const dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
  const diff = (d - L0) / d;
  if (pinA) { p[j] -= dx * diff; p[j + 1] -= dy * diff; p[j + 2] -= dz * diff; return; }
  p[i] += dx * diff * 0.5; p[i + 1] += dy * diff * 0.5; p[i + 2] += dz * diff * 0.5;
  p[j] -= dx * diff * 0.5; p[j + 1] -= dy * diff * 0.5; p[j + 2] -= dz * diff * 0.5;
}
