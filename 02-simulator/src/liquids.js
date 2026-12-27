// Broth, boiling water and chili oil: flat discs with shaders that do all the work.

import * as THREE from 'three';

const COMMON = `
  float lh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float ln(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(lh(i), lh(i + vec2(1, 0)), f.x), mix(lh(i + vec2(0, 1)), lh(i + vec2(1, 1)), f.x), f.y); }
  // cellular blobs: distance to the nearest of a jittered grid of points
  float cells(vec2 p, float t) {
    vec2 i = floor(p), f = fract(p); float d = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(lh(i + g), lh(i + g + 7.7));
      o = 0.5 + 0.35 * sin(t + 6.2831 * o);
      d = min(d, length(g + o - f));
    }
    return d;
  }
`;

// A shared lit-liquid material. Per-instance data: aLiq = (colorIndex, level, chili, heat), aSlosh = (sx, sz, swirl, skin)
export function liquidMaterial(kind) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.18, metalness: 0, transparent: kind !== 'water', opacity: 1, envMapIntensity: 1.0, depthWrite: true });
  const u = { uTime: { value: 0 } };
  m.userData.uniforms = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aLiq; attribute vec4 aSlosh;
        varying vec4 vLiq; varying vec4 vSl; varying vec2 vUv2;
        uniform float uTime;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLiq = aLiq; vSl = aSlosh; vUv2 = position.xz;
        // a gentle tilt from sloshing and a lively wobble
        float rr = length(position.xz);
        transformed.y += dot(position.xz, aSlosh.xy) * 1.0 + sin(uTime * 6.0 + rr * 30.0) * 0.003 * (1.0 + aLiq.w) * rr;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vLiq; varying vec4 vSl; varying vec2 vUv2;
        uniform float uTime;
        float gWater = 0.0;
        ${COMMON}`)
      .replace('#include <color_fragment>', `
        vec2 p = vUv2;
        float r = length(p);
        int ci = int(vLiq.x + 0.5);
        vec3 gold = vec3(0.3, 0.145, 0.045), dark = vec3(0.17, 0.065, 0.025), mixc = vec3(0.36, 0.26, 0.15), water = vec3(0.26, 0.27, 0.26);
        vec3 base = ci == 0 ? gold : ci == 1 ? dark : ci == 2 ? mixc : water;
        // swirl from stirring
        float a = atan(p.y, p.x) + vSl.z * (1.0 - r * 2.0);
        vec2 q = vec2(cos(a), sin(a)) * r;
        // fat droplets on the surface catch the light
        float fat = 1.0 - smoothstep(0.03, 0.07, cells(q * 16.0, uTime * 0.6));
        float fat2 = 1.0 - smoothstep(0.04, 0.1, cells(q * 7.0 + 3.0, uTime * 0.4));
        vec3 col = base * (0.88 + 0.2 * ln(q * 9.0));
        // deeper in the middle, lighter where it thins at the wall
        col *= 0.78 + 0.32 * smoothstep(0.0, 0.95, r / max(0.001, vLiq.y));
        col = mix(col, base * 1.45 + vec3(0.05, 0.035, 0.0), (fat * 0.3 + fat2 * 0.22) * (ci == 3 ? 0.0 : 1.0));
        // each fat bead has a bright rim, like the oil eyes on real broth
        float lv = max(0.001, vLiq.y);
        float fd = min(cells(q / lv * 2.4 + 5.0, uTime * 0.5), cells(q / lv * 4.5 + 9.0, uTime * 0.7) * 1.4);
        float eye = smoothstep(0.1, 0.13, fd) * (1.0 - smoothstep(0.13, 0.17, fd));
        float isFat = ci == 3 ? 0.0 : 1.0 - vSl.w;
        col = mix(col, base * 1.35, (1.0 - smoothstep(0.1, 0.13, fd)) * 0.45 * isFat);
        col += vec3(0.22, 0.15, 0.06) * eye * isFat;
        // the lanterns overhead reflect on the far side of the surface, broken up by ripples
        vec2 hp = p / lv - vec2(0.18, -0.5);
        float glint = exp(-dot(hp, hp) * 8.0) * (0.7 + 0.3 * ln(p * 9.0 + uTime * 0.8));
        col += vec3(0.55, 0.4, 0.22) * glint * (1.0 - vSl.w * 0.8) * (ci == 3 ? 0.4 : 1.0);
        // chili oil: red rings floating on top
        float chili = vLiq.z;
        float ch = (1.0 - smoothstep(0.04, 0.12, cells(q * 9.0 + 11.0, uTime * 0.3))) * smoothstep(0.0, 0.6, chili);
        col = mix(col, vec3(0.75, 0.12, 0.03), ch * 0.85);
        // a skin forms when the pot cools
        float skin = vSl.w;
        col = mix(col, col * 0.75 + vec3(0.06, 0.05, 0.03), skin * (0.5 + 0.5 * ln(p * 30.0)));
        // edge meniscus darkens a touch
        col *= 1.0 - 0.25 * smoothstep(0.7, 1.0, r / max(0.001, vLiq.y));
        // boiling water: rolling bubbles
        if (ci == 3) {
          // a rolling boil: soft domes swell, their rims catch the light, foam gathers at the wall
          float b1 = cells(p * 4.5 + vec2(0.0, uTime * 0.25), uTime * 2.2);
          float b2 = cells(p * 9.0 - vec2(uTime * 0.3, 0.0), uTime * 3.1);
          // the boil churns harder in patches, so bubbles come and go instead of tiling the pot
          float act = smoothstep(0.25, 0.75, ln(p * 2.2 + vec2(uTime * 0.35, -uTime * 0.2)));
          float dome = smoothstep(0.5, 0.0, b1) * (0.4 + 0.6 * act);
          col = vec3(0.09, 0.10, 0.10) + vec3(0.12, 0.11, 0.09) * dome;
          float rim = smoothstep(0.28 + 0.06 * act, 0.36, b1) * (1.0 - smoothstep(0.36, 0.46 - 0.05 * (1.0 - act), b1));
          col += vec3(0.32, 0.32, 0.3) * rim * (0.25 + 0.75 * act);
          col += vec3(0.25, 0.25, 0.23) * smoothstep(0.12, 0.04, b2) * 0.45 * (1.0 - act);
          col += vec3(0.4, 0.4, 0.37) * smoothstep(0.84, 0.98, r) * (0.6 + 0.4 * ln(p * 20.0 + uTime));
          gWater = dome;
        }
        diffuseColor.rgb = col;
        diffuseColor.a = ci == 3 ? 0.9 : 0.96;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(0.08, 0.55, vSl.w);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float e = 0.02;
          float fq = vLiq.x > 2.5 ? 9.0 : 14.0;
          float h0 = ln(vUv2 * fq + uTime * 0.8), hx = ln((vUv2 + vec2(e, 0.0)) * fq + uTime * 0.8), hz = ln((vUv2 + vec2(0.0, e)) * fq + uTime * 0.8);
          float amp = vLiq.x > 2.5 ? 0.25 + gWater * 0.6 : 0.15 + vLiq.w * 0.2;
          vec3 nb = normalize(vec3(-(hx - h0) * amp, 1.0, -(hz - h0) * amp));
          normal = normalize((viewMatrix * vec4(nb, 0.0)).xyz);
        }`);
  };
  m.customProgramCacheKey = () => 'liquid' + kind;
  return m;
}

// Instanced discs: unit radius in xz; the instance matrix scales to the liquid radius.
export class LiquidDiscs {
  constructor(count, mat) {
    const g = new THREE.CircleGeometry(1, 36);
    g.rotateX(-Math.PI / 2);
    this.liq = new Float32Array(count * 4);
    this.sl = new Float32Array(count * 4);
    g.setAttribute('aLiq', new THREE.InstancedBufferAttribute(this.liq, 4));
    g.setAttribute('aSlosh', new THREE.InstancedBufferAttribute(this.sl, 4));
    this.mesh = new THREE.InstancedMesh(g, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.count = count;
    this.m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
  }
  set(i, x, y, z, r, color, chili, heat, sx, sz, swirl, skin) {
    this.m.makeScale(r, 1, r).setPosition(x, y, z);
    this.mesh.setMatrixAt(i, this.m);
    const o = i * 4;
    this.liq[o] = color; this.liq[o + 1] = 1; this.liq[o + 2] = chili; this.liq[o + 3] = heat;
    this.sl[o] = sx; this.sl[o + 1] = sz; this.sl[o + 2] = swirl; this.sl[o + 3] = skin;
  }
  hide(i) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); }
  commit() {
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.geometry.attributes.aLiq.needsUpdate = true;
    this.mesh.geometry.attributes.aSlosh.needsUpdate = true;
  }
}

// The stream from a ladle or jug: a short wobbly tube rebuilt each frame.
export class Stream {
  constructor(mat) {
    this.n = 10; this.sides = 6;
    const nv = this.n * this.sides;
    this.pos = new Float32Array(nv * 3);
    this.nrm = new Float32Array(nv * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let s = 0; s < this.n - 1; s++) for (let a = 0; a < this.sides; a++) {
      const a2 = (a + 1) % this.sides;
      const i0 = s * this.sides + a, i1 = s * this.sides + a2, i2 = (s + 1) * this.sides + a, i3 = (s + 1) * this.sides + a2;
      idx.push(i0, i2, i1, i1, i2, i3);
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  // from (x0,y0,z0) falling to y1 at (x1,z1)
  update(on, x0, y0, z0, x1, y1, z1, r, t) {
    this.mesh.visible = on;
    if (!on) return;
    const P = this.pos, N = this.nrm;
    let v = 0;
    for (let s = 0; s < this.n; s++) {
      const k = s / (this.n - 1);
      const x = x0 + (x1 - x0) * k, z = z0 + (z1 - z0) * k;
      const y = y0 + (y1 - y0) * k * k;
      const rad = r * (1 - 0.45 * k) * (1 + 0.15 * Math.sin(t * 40 + s * 2.1));
      for (let a = 0; a < this.sides; a++) {
        const ang = (a / this.sides) * Math.PI * 2;
        const cx = Math.cos(ang), cz = Math.sin(ang);
        P[v * 3] = x + cx * rad; P[v * 3 + 1] = y; P[v * 3 + 2] = z + cz * rad;
        N[v * 3] = cx; N[v * 3 + 1] = 0; N[v * 3 + 2] = cz;
        v++;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
}
