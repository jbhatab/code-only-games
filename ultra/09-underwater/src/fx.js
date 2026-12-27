// Effects: glow halos, bubbles, sand puffs, the scan beam, the lamp's volume
// beam, the sonar shell and the ending's light wave. Pooled, instanced.
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, isPhone } from './gfx.js';
import { makeRng } from './util.js';

const rng = makeRng(5);

function quadInstanced(cap, attrs) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('uv', base.attributes.uv);
  const out = {};
  for (const [name, size] of attrs) {
    const at = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
    at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, at);
    out[name] = at;
  }
  g.instanceCount = 0;
  return { g, a: out };
}

// ---------------------------------------------------------------------------
// Glow halos: soft additive sprites that carry further through the water.
export const glows = { n: 0, cap: isPhone ? 500 : 900, mesh: null, a: null };
export function makeGlows() {
  const { g, a } = quadInstanced(glows.cap, [['iPos', 4], ['iCol', 4]]);
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      attribute vec4 iPos; attribute vec4 iCol;
      varying vec2 vUv; varying vec3 vC;
      void main() {
        vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
        // a negative size marks a beacon: it carries much further
        float beacon = step(iPos.w, 0.0);
        float sz = abs(iPos.w);
        // pull toward the camera a little so halos sit over their bodies
        mv.xyz += normalize(-mv.xyz) * min(sz * 0.4, 1.5);
        mv.xy += position.xy * sz;
        vUv = position.xy * 2.0;
        float dist = length(iPos.xyz - uCamPos);
        vec3 T = exp(-dist * uExt * mix(0.5, 0.09, beacon));
        vC = iCol.rgb * iCol.a * T;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec2 vUv; varying vec3 vC;
      void main() {
        float r2 = dot(vUv, vUv);
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 5.0) * 0.8 + exp(-r2 * 40.0) * 1.6;
        a *= 1.0 - r2;
        vec3 c = vC * a;
        if (uPost < 0.5) { c *= uExposure; c = c / (1.0 + c); }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  glows.mesh = new THREE.Mesh(g, mat);
  glows.mesh.frustumCulled = false;
  glows.mesh.renderOrder = 8;
  glows.a = a; glows.g = g;
  return glows.mesh;
}
export function glowBegin() { glows.n = 0; }
export function glow(x, y, z, size, r, g, b, k) {
  if (glows.n >= glows.cap || k <= 0.01) return;
  const i = glows.n++ * 4;
  const P = glows.a.iPos.array, C = glows.a.iCol.array;
  P[i] = x; P[i + 1] = y; P[i + 2] = z; P[i + 3] = size;
  C[i] = r; C[i + 1] = g; C[i + 2] = b; C[i + 3] = k;
}
export function glowEnd() {
  glows.g.instanceCount = glows.n;
  for (const k of ['iPos', 'iCol']) { const at = glows.a[k]; at.clearUpdateRanges(); at.addUpdateRange(0, glows.n * 4); at.needsUpdate = true; }
}

// ---------------------------------------------------------------------------
// Particles: bubbles (rings) and silt puffs (soft clouds), one pool each.
class Pool {
  constructor(cap, kind) {
    this.cap = cap; this.kind = kind;
    this.p = new Float32Array(cap * 3); this.v = new Float32Array(cap * 3);
    this.life = new Float32Array(cap); this.max = new Float32Array(cap); this.size = new Float32Array(cap); this.seed = new Float32Array(cap);
    this.n = 0; // ring buffer head
    const { g, a } = quadInstanced(cap, [['iPos', 4], ['iDat', 4]]);
    this.g = g; this.a = a;
    const bubble = kind === 'bubble';
    const mat = new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false,
      blending: bubble ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: GLSL_COMMON + /* glsl */`
        attribute vec4 iPos; attribute vec4 iDat;
        varying vec2 vUv; varying vec3 vL; varying float vA;
        void main() {
          vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
          // big bubbles flatten into wobbling caps as they rise
          float sq = iDat.y * (0.75 + 0.25 * sin(uTime * 11.0 + iDat.z));
          mv.xy += position.xy * iPos.w * vec2(1.0 + sq, 1.0 - sq * 0.55);
          vUv = position.xy * 2.0;
          vec3 p = iPos.xyz;
          float inCone;
          vec3 l = skyAmbient(p.y, 1.0) * 1.4 + sunAt(p.y) * 0.6 + lampAt(p, normalize(uLampPos.xyz - p), inCone) * 1.5 + pointLights(p, vec3(0.0, 1.0, 0.0));
          vL = water(l, p);
          vA = iDat.x;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: GLSL_FRAG + (bubble ? /* glsl */`
        varying vec2 vUv; varying vec3 vL; varying float vA;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          // a bubble is a mirror: its upper rim shows the bright surface by total
          // internal reflection, its underside the dark water below
          float ring = smoothstep(0.62, 0.93, r) * (1.0 - smoothstep(0.93, 1.0, r));
          float top = 0.25 + 0.95 * smoothstep(-0.7, 0.85, vUv.y);
          float hi = exp(-dot(vUv - vec2(-0.3, 0.42), vUv - vec2(-0.3, 0.42)) * 26.0);
          float body = 0.05 + 0.1 * smoothstep(0.2, -0.9, vUv.y) * (1.0 - r);
          float a = (ring * top + hi * 1.3 + body) * vA;
          gl_FragColor = vec4(finalize(vL * 1.6 + 0.02) * a, 1.0);
        }` : /* glsl */`
        varying vec2 vUv; varying vec3 vL; varying float vA;
        void main() {
          float r2 = dot(vUv, vUv);
          if (r2 > 1.0) discard;
          float a = exp(-r2 * 3.0) * (1.0 - r2) * vA;
          gl_FragColor = vec4(finalize(vL * vec3(0.85, 0.8, 0.7)), a * 0.55);
        }`),
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = bubble ? 7 : 4;
  }
  spawn(x, y, z, vx, vy, vz, life, size) {
    const i = this.n; this.n = (this.n + 1) % this.cap;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.life[i] = life; this.max[i] = life; this.size[i] = size; this.seed[i] = rng() * 6.28;
  }
  update(dt, t) {
    const bubble = this.kind === 'bubble';
    let n = 0;
    const P = this.a.iPos.array, D = this.a.iDat.array;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      const k = i * 3;
      if (bubble) {
        this.v[k + 1] = Math.min(this.v[k + 1] + dt * 3, 2.2 + this.size[i] * 6);
        const wob = 1.5 + this.size[i] * 30;
        this.v[k] += Math.sin(t * 7 + this.seed[i]) * dt * wob; this.v[k + 2] += Math.cos(t * 6 + this.seed[i]) * dt * wob;
        this.v[k] *= 0.97; this.v[k + 2] *= 0.97;
        if (this.p[k + 1] > -0.6) this.life[i] = 0;
      } else {
        const d = Math.exp(-1.6 * dt);
        this.v[k] *= d; this.v[k + 1] = this.v[k + 1] * d - 0.05 * dt; this.v[k + 2] *= d;
      }
      this.p[k] += this.v[k] * dt; this.p[k + 1] += this.v[k + 1] * dt; this.p[k + 2] += this.v[k + 2] * dt;
      const f = this.life[i] / this.max[i];
      const j = n * 4;
      P[j] = this.p[k]; P[j + 1] = this.p[k + 1]; P[j + 2] = this.p[k + 2];
      P[j + 3] = bubble ? this.size[i] * (1 + (1 - f) * 0.4) : this.size[i] * (1 + (1 - f) * 2.2);
      D[j] = bubble ? Math.min(1, f * 4) : Math.min(1, f * 1.5) * Math.min(1, (1 - f) * 8);
      D[j + 1] = bubble ? Math.min(0.45, Math.max(0, this.size[i] - 0.035) * 9) : 0;
      D[j + 2] = this.seed[i];
      n++;
    }
    this.g.instanceCount = n;
    for (const key of ['iPos', 'iDat']) { const at = this.a[key]; at.clearUpdateRanges(); at.addUpdateRange(0, n * 4); at.needsUpdate = true; }
  }
}
export const bubbles = new Pool(isPhone ? 380 : 700, 'bubble');
export const silt = new Pool(isPhone ? 90 : 160, 'silt');

export function bubbleBurst(x, y, z, n, spread, size = 0.06, up = 1.2) {
  for (let i = 0; i < n; i++) bubbles.spawn(x + (rng() - 0.5) * spread, y + (rng() - 0.5) * spread, z + (rng() - 0.5) * spread, (rng() - 0.5) * 0.8, up + rng() * 0.8, (rng() - 0.5) * 0.8, 3 + rng() * 4, size * (0.5 + rng()));
}
export function siltPuff(x, y, z, n, spread, size = 1.2) {
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28;
    silt.spawn(x + Math.cos(a) * spread * rng(), y + rng() * 0.4, z + Math.sin(a) * spread * rng(), Math.cos(a) * (1 + rng() * 2), 0.4 + rng() * 0.9, Math.sin(a) * (1 + rng() * 2), 2 + rng() * 2.5, size * (0.6 + rng() * 0.6));
  }
}

// ---------------------------------------------------------------------------
// Scan beam: a thin animated cylinder from the scanner to the target.
export function makeScanBeam() {
  const g = new THREE.CylinderGeometry(0.02, 0.32, 1, 12, 1, true);
  g.translate(0, 0.5, 0);
  g.rotateX(Math.PI / 2); // along +z
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uProg: { value: 0 }, uOn: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying float vZ;
      void main() { vUv = uv; vZ = position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uProg; uniform float uOn;
      varying vec2 vUv; varying float vZ;
      void main() {
        float lines = 0.5 + 0.5 * sin(vZ * 40.0 - uTime * 18.0);
        float edge = 0.6 + 0.4 * sin(vUv.x * 6.2831 * 3.0 + uTime * 4.0);
        float a = (0.18 + lines * 0.35) * edge * uOn * (0.6 + uProg * 0.6);
        gl_FragColor = vec4(vec3(0.35, 0.95, 1.0) * a, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 9;
  m.visible = false;
  return m;
}

// Lamp volume: a cone of lit water in front of the diver, strongest in the dark.
export function makeLampCone() {
  const g = new THREE.ConeGeometry(1, 1, 24, 8, true);
  g.translate(0, -0.5, 0);
  g.rotateX(-Math.PI / 2); // apex at origin, opening along +z
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uK: { value: 0 }, uAxis: { value: new THREE.Vector3(0, 0, 1) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying float vZ; varying vec3 vW; varying vec3 vN;
      void main() {
        vZ = position.z;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      uniform float uK; uniform vec3 uAxis;
      varying float vZ; varying vec3 vW; varying vec3 vN;
      void main() {
        vec3 V = normalize(uCamPos - vW);
        float side = abs(dot(normalize(vN), V));
        float along = 1.0 - smoothstep(0.0, 1.0, vZ);
        vec3 axis = normalize(vec3(uAxis));
        float a = side * side * along * along * smoothstep(0.0, 0.05, vZ) * uK;
        // seen from behind, the cone would read as a flat disc: fade it out
        a *= 1.0 - smoothstep(0.55, 0.92, abs(dot(V, axis)));
        float flick = 0.9 + 0.1 * texture2D(uNoiseTex, vW.xz * 0.05 + uTime * 0.02).r;
        gl_FragColor = vec4(vec3(0.75, 0.88, 0.85) * a * flick * 0.3, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

// Sonar: an expanding luminous shell.
export function makeSonar() {
  const g = new THREE.SphereGeometry(1, 32, 16);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uA: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      uniform float uA; uniform vec3 uCamPos;
      varying vec3 vN; varying vec3 vW;
      void main() {
        float f = 1.0 - abs(dot(normalize(vN), normalize(uCamPos - vW)));
        float lines = 0.6 + 0.4 * sin(vW.y * 2.0);
        gl_FragColor = vec4(vec3(0.3, 0.9, 1.0) * pow(f, 3.0) * uA * lines * 0.8, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false; m.visible = false; m.renderOrder = 9;
  return m;
}

// The ending's column of light: a soft vertical beam rising from the Lantern.
export function makeBeam(x, y0, z, height) {
  const g = new THREE.CylinderGeometry(1, 1, 1, 16, 32, true);
  g.translate(0, 0.5, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uFront: { value: 0 }, uK: { value: 0 }, uH: { value: height } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uH;
      varying vec3 vW; varying vec3 vN; varying float vY;
      void main() {
        vY = position.y * uH;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      uniform float uFront; uniform float uK;
      varying vec3 vW; varying vec3 vN; varying float vY;
      void main() {
        vec3 V = normalize(uCamPos - vW);
        float side = abs(dot(normalize(vN), V));
        // a soft core that fades to nothing at the edge, so it reads as light in water, not a tube
        float core = pow(side, 4.0);
        float lead = 1.0 - smoothstep(uFront - 25.0, uFront, vY);
        float tip = exp(-abs(vY - uFront) * 0.08) * 1.5;
        float ang = atan(vN.z, vN.x);
        float n = texture2D(uNoiseTex, vec2(ang * 0.4, vY * 0.012 - uTime * 0.25)).r;
        // long streaks of brighter and darker water drifting up the column
        float st = texture2D(uNoiseTex, vec2(ang * 1.7 + 0.3, vY * 0.003 - uTime * 0.05)).g;
        st = smoothstep(0.25, 0.85, st);
        vec3 c = mix(vec3(1.0, 0.82, 0.5), vec3(0.45, 0.95, 1.1), smoothstep(0.0, 260.0, vY));
        float a = core * (lead * (0.3 + 0.35 * n + 0.6 * st) + tip * step(vY, uFront + 4.0)) * uK;
        // the base sits in the Lantern's heart: fade it in above the petals
        a *= smoothstep(0.0, 6.0, vY);
        gl_FragColor = vec4(c * a * 0.38, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y0, z);
  m.scale.set(4.2, height, 4.2);
  m.frustumCulled = false;
  m.renderOrder = 7;
  m.visible = false;
  return m;
}
