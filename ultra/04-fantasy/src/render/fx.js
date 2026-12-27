// Effects: GPU animated particles (one draw for soft ones, one for glowing ones), tumbling debris,
// ground telegraph decals, the breath beam, the grapple chain and the sword trail.
import * as THREE from 'three';
import { U, PARS, ATMO, LAYER_FX } from './look.js';
import { debrisMaterial } from './materials.js';
import { makeRng } from '../core/math.js';

const rng = makeRng(99);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _eu = new THREE.Euler();

// Particle kinds, chosen in the fragment shader.
export const K = { DUST: 0, PETAL: 1, SPARK: 2, GLOW: 3, MIST: 4, LEAF: 5, STREAK: 6 };

class ParticlePool {
  constructor(count, additive) {
    this.count = count;
    this.next = 0;
    this.lo = Infinity;
    this.hi = -1;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const mk = (n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(count * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aP = mk(3); this.aV = mk(3); this.aT = mk(4); this.aC = mk(4); this.aK = mk(4);
    for (let i = 0; i < count; i++) this.aT.array[i * 4] = -1e6;
    g.setAttribute('aP', this.aP);
    g.setAttribute('aV', this.aV);
    g.setAttribute('aT', this.aT);
    g.setAttribute('aC', this.aC);
    g.setAttribute('aK', this.aK);
    g.instanceCount = count;
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, uAdd: { value: additive ? 1 : 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aP; attribute vec3 aV; attribute vec4 aT; attribute vec4 aC; attribute vec4 aK;
        uniform float uTime;
        varying vec2 vUv; varying vec4 vC; varying float vKind; varying float vAge; varying float vSeed; varying vec3 vW; varying float vZ; varying float vSize;
        void main() {
          float age = uTime - aT.x;
          vUv = uv; vC = aC; vKind = aK.x; vSeed = aK.w;
          if (age < 0.0 || age > aT.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float k = aK.y;
          float fall = (1.0 - exp(-k * age)) / max(k, 0.0001);
          vec3 p = aP + aV * fall + vec3(0.0, -0.5 * aK.z * age * age, 0.0);
          // petals and leaves flutter
          if (aK.x == 1.0 || aK.x == 5.0) p += vec3(sin(age * 3.1 + aK.w * 7.0), 0.0, cos(age * 2.3 + aK.w * 5.0)) * 0.6;
          float t = age / aT.y;
          vAge = t;
          float size = mix(aT.z, aT.w, t);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vW = (modelMatrix * vec4(p, 1.0)).xyz; vZ = -mv.z; vSize = size;
          vec2 off = position.xy;
          float rot = aK.w * 6.28 + age * (aK.x == 1.0 || aK.x == 5.0 ? 2.5 : 0.3);
          if (aK.x == 6.0 || aK.x == 2.0) {
            // stretch sparks along their screen velocity
            vec3 vel = aV * exp(-k * age) + vec3(0.0, -aK.z * age, 0.0);
            vec4 mv2 = modelViewMatrix * vec4(p + vel * 0.05, 1.0);
            vec2 dir = mv2.xy - mv.xy;
            float l = length(dir);
            dir = l > 1e-4 ? dir / l : vec2(1.0, 0.0);
            vec2 nrm = vec2(-dir.y, dir.x);
            mv.xy += dir * off.x * (size + l * 6.0) + nrm * off.y * size * 0.3;
          } else {
            float c = cos(rot), s = sin(rot);
            mv.xy += mat2(c, s, -s, c) * off * size;
          }
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        uniform float uAdd; uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNearFar;
        varying vec2 vUv; varying vec4 vC; varying float vKind; varying float vAge; varying float vSeed; varying vec3 vW; varying float vZ; varying float vSize;
        float linZ(float d) { float n = uNearFar.x, f = uNearFar.y; return n * f / (f - d * (f - n)); }
        void main() {
          vec2 q = vUv - 0.5;
          float a = 0.0;
          vec3 col = vC.rgb;
          if (vKind == 0.0 || vKind == 4.0) {
            float n = texture(uNoise, vUv * 0.35 + vSeed).g;
            float d = length(q) * 2.0 + (n - 0.5) * 0.7;
            a = smoothstep(1.0, 0.25, d);
            a *= vKind == 4.0 ? (1.0 - vAge) * min(vAge * 5.0, 1.0) : (1.0 - vAge * vAge) * min(vAge * 8.0, 1.0);
            col *= 0.85 + n * 0.3;
          } else if (vKind == 1.0 || vKind == 5.0) {
            // a petal: a pointed oval with a pale heart
            vec2 p = q * vec2(2.6, 1.6);
            float d = length(p) + abs(p.x) * 0.35;
            a = smoothstep(0.95, 0.7, d) * (1.0 - smoothstep(0.75, 1.0, vAge));
            col = mix(col, vec3(1.0), smoothstep(0.6, 0.0, d) * 0.35);
          } else if (vKind == 2.0 || vKind == 6.0) {
            float d = length(q * vec2(1.0, 2.2)) * 2.0;
            a = smoothstep(1.0, 0.0, d) * (1.0 - vAge);
            col = mix(col, vec3(1.0, 0.97, 0.9), smoothstep(0.5, 0.0, d));
          } else {
            float d = length(q) * 2.0;
            a = pow(max(1.0 - d, 0.0), 2.0) * (1.0 - vAge) * min(vAge * 10.0, 1.0);
          }
          a *= vC.a;
          // soft against the scene: fade where the sprite meets stone
          float sz = linZ(texture(uDepth, gl_FragCoord.xy / uRes).r);
          a *= clamp((sz - vZ) / max(vSize * 0.6, 0.15), 0.0, 1.0);
          if (a < 0.004) discard;
          vec3 V = normalize(cameraPosition - vW);
          if (uAdd > 0.5) {
            col *= 5.0;
          } else {
            // dust and mist: lit by the sun (bright when it is behind them) and the sky
            float fwd = hgPhase(dot(-V, uSunDir), 0.55);
            vec3 sun = uSunCol * (1.0 - uStorm * 0.7);
            vec3 amb = textureLod(uEnv, vec3(0.0, 1.0, 0.0), uEnvMax).rgb;
            float thin = vKind == 1.0 || vKind == 5.0 ? 0.25 : 1.0;
            col *= sun * (0.06 + fwd * 0.35 * thin) + amb * 0.9;
            // the far ones melt into the haze
            float tr = exp(-fogDepth(cameraPosition, -V, length(vW - cameraPosition)));
            col = col * tr + hazeColor(-V) * (1.0 - tr);
          }
          if (uAdd > 0.5) gl_FragColor = vec4(col * a, a);
          else gl_FragColor = vec4(col, a);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.layers.set(LAYER_FX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 12 : 10;
  }

  spawn(time, x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, kind, drag = 1, grav = 0) {
    const i = this.next;
    this.next = (this.next + 1) % this.count;
    this.aP.array.set([x, y, z], i * 3);
    this.aV.array.set([vx, vy, vz], i * 3);
    const t = this.aT.array;
    t[i * 4] = time; t[i * 4 + 1] = life; t[i * 4 + 2] = s0; t[i * 4 + 3] = s1;
    const c = this.aC.array;
    c[i * 4] = r; c[i * 4 + 1] = g; c[i * 4 + 2] = b; c[i * 4 + 3] = a;
    const k = this.aK.array;
    k[i * 4] = kind; k[i * 4 + 1] = drag; k[i * 4 + 2] = grav; k[i * 4 + 3] = rng();
    if (i < this.lo) this.lo = i;
    if (i > this.hi) this.hi = i;
  }

  upload() {
    if (this.hi < 0) return;
    for (const a of [this.aP, this.aV, this.aT, this.aC, this.aK]) {
      a.clearUpdateRanges();
      a.addUpdateRange(this.lo * a.itemSize, (this.hi - this.lo + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.lo = Infinity;
    this.hi = -1;
  }

  clear() {
    for (let i = 0; i < this.count; i++) this.aT.array[i * 4] = -1e6;
    this.lo = 0;
    this.hi = this.count - 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Ground telegraphs. kind 0: a target ring that fills with runes. 1: an expanding shockwave.
// 2: a swept band (sector). 3: a line path.
const DECAL_VS = /* glsl */ `
  varying vec2 vUv; varying vec3 vW;
  void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const DECAL_FS = /* glsl */ `
  uniform float uKind; uniform float uFill; uniform float uAlpha; uniform vec3 uColor; uniform float uTime;
  uniform float uInner; uniform float uArc0; uniform float uArc1;
  varying vec2 vUv; varying vec3 vW;
  float hash(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    vec2 q = (vUv - 0.5) * 2.0;
    float r = length(q);
    float ang = atan(q.y, q.x);
    float a = 0.0;
    vec3 col = uColor;
    if (uKind < 0.5) {
      float edge = smoothstep(0.035, 0.0, abs(r - 0.95));
      float inner = smoothstep(0.03, 0.0, abs(r - 0.95 * uFill)) * step(0.05, uFill);
      float fill = step(r, 0.95 * uFill) * 0.22;
      // a ring of runes between two thin circles
      float band = step(0.74, r) * step(r, 0.86);
      float seg = floor((ang + 3.1416) / 6.2832 * 24.0);
      float glyph = step(0.45, hash(seg + 3.0)) * step(abs(fract((ang + 3.1416) / 6.2832 * 24.0) - 0.5), 0.3);
      float runes = band * glyph * (0.5 + 0.5 * step(fract((ang + 3.1416) / 6.2832 - uTime * 0.15), uFill));
      float thin = smoothstep(0.02, 0.0, abs(r - 0.72)) + smoothstep(0.02, 0.0, abs(r - 0.88));
      a = edge + inner * 0.9 + fill + runes * 0.7 + thin * 0.5;
      a *= step(r, 1.0);
    } else if (uKind < 1.5) {
      float w = 0.06;
      a = smoothstep(w, 0.0, abs(r - uFill)) * step(r, 1.0);
      a += smoothstep(0.25, 0.0, uFill - r) * step(r, uFill) * 0.25;
    } else if (uKind < 2.5) {
      float t = (ang - uArc0) / (uArc1 - uArc0);
      float inArc = step(0.0, t) * step(t, 1.0) * step(uInner, r) * step(r, 1.0);
      float sweep = step(t, uFill);
      float edgeA = smoothstep(0.04, 0.0, abs(r - 1.0)) + smoothstep(0.04, 0.0, abs(r - uInner));
      float chev = step(0.5, fract(t * 10.0 - uTime * 2.0)) * 0.25;
      a = inArc * (0.18 + edgeA * 0.8 + chev + sweep * 0.25);
    } else {
      float side = abs(vUv.y - 0.5) * 2.0;
      float along = vUv.x;
      float edge = smoothstep(0.12, 0.0, abs(side - 0.85));
      float chev = step(0.5, fract(along * 14.0 - uTime * 3.0)) * step(side, 0.6) * 0.35;
      a = (edge * 0.9 + chev + step(along, uFill) * 0.2) * step(side, 1.0);
    }
    a *= uAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * a * 2.6, a);
  }`;

class Decal {
  constructor(parent) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uKind: { value: 0 }, uFill: { value: 0 }, uAlpha: { value: 1 }, uColor: { value: new THREE.Color('#ffb347') },
        uTime: U.uTime, uInner: { value: 0.5 }, uArc0: { value: 0 }, uArc1: { value: 1 },
      },
      vertexShader: DECAL_VS,
      fragmentShader: DECAL_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.mat);
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
    this.active = false;
    this.owner = null;
  }
}

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.soft = new ParticlePool(1400, false);
    this.glow = new ParticlePool(700, true);
    scene.add(this.soft.mesh);
    scene.add(this.glow.mesh);
    this.time = 0;
    this.decals = [];
    for (let i = 0; i < 10; i++) this.decals.push(new Decal(scene));
    this.shocks = [];
    // debris: tumbling rocks simulated on the CPU, drawn as one instanced mesh
    const rock = new THREE.IcosahedronGeometry(1, 0);
    this.debrisMat = debrisMaterial();
    this.debris = new THREE.InstancedMesh(rock, this.debrisMat, 80);
    this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.frustumCulled = false;
    this.debris.count = 0;
    scene.add(this.debris);
    this.rocks = [];
    for (let i = 0; i < 80; i++) {
      this.rocks.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: new THREE.Vector3(), s: 1, t: 0 });
    }
    this._buildBeam(scene);
    this._buildChain(scene);
    this._buildTrail(scene);
  }

  _buildBeam(scene) {
    const g = new THREE.CylinderGeometry(1, 1, 1, 16, 8, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uAlpha: { value: 0 }, uNoise: U.uNoise, uWarm: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uAlpha; uniform sampler2D uNoise; uniform float uWarm;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV;
        void main() {
          float f = abs(dot(normalize(vN), normalize(vV)));
          float core = pow(f, 2.0);
          float n = texture(uNoise, vec2(vUv.x * 2.0, vUv.y * 3.0 - uTime * 2.5)).r;
          float n2 = texture(uNoise, vec2(vUv.x * 3.0 + 0.3, vUv.y * 5.0 - uTime * 4.0)).g;
          float a = (core * 0.9 + 0.15) * (0.55 + n * 0.6 + n2 * 0.3) * uAlpha;
          vec3 col = mix(vec3(0.75, 1.0, 0.55), vec3(1.0, 0.85, 0.45), uWarm) * (0.8 + core) * 6.0;
          gl_FragColor = vec4(col * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(g, this.beamMat);
    this.beam.visible = false;
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 13;
    scene.add(this.beam);
  }

  _buildChain(scene) {
    const g = new THREE.CylinderGeometry(0.05, 0.05, 1, 5, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    this.chainMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.2, 0.9) });
    this.chain = new THREE.Mesh(g, this.chainMat);
    this.chain.visible = false;
    this.chain.frustumCulled = false;
    scene.add(this.chain);
  }

  _buildTrail(scene) {
    const N = 14;
    this.trailN = N;
    const g = new THREE.BufferGeometry();
    this.trailPos = new Float32Array(N * 2 * 3);
    const uv = new Float32Array(N * 2 * 2);
    const idx = [];
    for (let i = 0; i < N; i++) {
      uv[i * 4] = i / (N - 1); uv[i * 4 + 1] = 0;
      uv[i * 4 + 2] = i / (N - 1); uv[i * 4 + 3] = 1;
      if (i < N - 1) {
        const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.trailMat = new THREE.ShaderMaterial({
      uniforms: { uAlpha: { value: 1 }, uColor: { value: new THREE.Color('#fff0c8') }, uNoise: U.uNoise },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha; uniform vec3 uColor; uniform sampler2D uNoise; varying vec2 vUv;
        void main() {
          // a thin smear of air behind the edge: bright only right at the blade, streaked, quickly gone
          float n = texture(uNoise, vec2(vUv.x * 0.7, vUv.y * 0.3)).r;
          float streak = texture(uNoise, vec2(vUv.x * 0.15, vUv.y * 2.5)).g;
          float edge = pow(smoothstep(0.35, 1.0, vUv.y), 2.0);
          float a = pow(vUv.x, 2.2) * edge * (0.35 + n * 0.5) * (0.6 + streak * 0.8) * uAlpha;
          gl_FragColor = vec4(uColor * a * 1.1, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.trail = new THREE.Mesh(g, this.trailMat);
    this.trail.visible = false;
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 14;
    scene.add(this.trail);
  }

  // ---------------------------------------------------------------------------------------------
  puff(p, n, opts = {}) {
    const col = opts.color ?? [0.86, 0.8, 0.7];
    const spd = opts.speed ?? 3;
    const size = opts.size ?? 1.5;
    const up = opts.up ?? 1;
    for (let i = 0; i < n; i++) {
      const a = rng() * 6.283, s = spd * (0.4 + rng() * 0.8);
      const sp = opts.spread ?? 0.5;
      this.soft.spawn(this.time, p.x + (rng() - 0.5) * sp, p.y + rng() * 0.3, p.z + (rng() - 0.5) * sp,
        Math.cos(a) * s, up * (0.5 + rng()) * s * 0.5, Math.sin(a) * s,
        (opts.life ?? 1.4) * (0.7 + rng() * 0.6), size * (0.5 + rng() * 0.5), size * (1.6 + rng()),
        col[0] * (0.9 + rng() * 0.2), col[1] * (0.9 + rng() * 0.2), col[2] * (0.9 + rng() * 0.2), opts.alpha ?? 0.8,
        K.DUST, opts.drag ?? 2.2, opts.grav ?? -0.4);
    }
  }

  sparks(p, n, opts = {}) {
    const col = opts.color ?? [1, 0.8, 0.4];
    const spd = opts.speed ?? 9;
    for (let i = 0; i < n; i++) {
      _v.set(rng() - 0.5, rng() * 0.8 + (opts.lift ?? 0.2), rng() - 0.5).normalize().multiplyScalar(spd * (0.4 + rng() * 0.8));
      if (opts.dir) _v.addScaledVector(opts.dir, spd * 0.6);
      this.glow.spawn(this.time, p.x, p.y, p.z, _v.x, _v.y, _v.z, (opts.life ?? 0.45) * (0.6 + rng() * 0.8),
        opts.size ?? 0.12, (opts.size ?? 0.12) * 0.5, col[0], col[1], col[2], 1, K.SPARK, 2.5, opts.grav ?? 9);
    }
  }

  glowBurst(p, n, opts = {}) {
    const col = opts.color ?? [1, 0.78, 0.35];
    for (let i = 0; i < n; i++) {
      _v.set(rng() - 0.5, rng() - 0.3, rng() - 0.5).normalize().multiplyScalar((opts.speed ?? 4) * (0.3 + rng()));
      this.glow.spawn(this.time, p.x + (rng() - 0.5) * (opts.spread ?? 0.3), p.y + (rng() - 0.5) * (opts.spread ?? 0.3),
        p.z + (rng() - 0.5) * (opts.spread ?? 0.3), _v.x, _v.y, _v.z, (opts.life ?? 1.2) * (0.6 + rng() * 0.8),
        opts.size ?? 0.5, (opts.size ?? 0.5) * 0.2, col[0], col[1], col[2], opts.alpha ?? 0.9, K.GLOW, opts.drag ?? 1.5, opts.grav ?? -0.5);
    }
  }

  petals(p, n, opts = {}) {
    for (let i = 0; i < n; i++) {
      const pink = rng() < 0.6;
      const spd = opts.speed ?? 3;
      this.soft.spawn(this.time, p.x + (rng() - 0.5) * (opts.spread ?? 1), p.y + (rng() - 0.5) * (opts.spread ?? 1),
        p.z + (rng() - 0.5) * (opts.spread ?? 1), (rng() - 0.5) * spd + (opts.wind ?? 0), rng() * spd * 0.6, (rng() - 0.5) * spd,
        (opts.life ?? 3) * (0.7 + rng() * 0.6), 0.22, 0.2, pink ? 0.96 : 1, pink ? 0.8 : 0.95, pink ? 0.86 : 0.88, 1,
        opts.leaf ? K.LEAF : K.PETAL, 0.8, opts.grav ?? 0.6);
    }
  }

  mist(p, n, opts = {}) {
    for (let i = 0; i < n; i++) {
      this.soft.spawn(this.time, p.x + (rng() - 0.5) * (opts.spread ?? 4), p.y + (rng() - 0.5) * 1.5, p.z + (rng() - 0.5) * (opts.spread ?? 4),
        (rng() - 0.5) * (opts.speed ?? 2), (opts.rise ?? 0.6) * rng(), (rng() - 0.5) * (opts.speed ?? 2),
        (opts.life ?? 3) * (0.7 + rng() * 0.6), opts.size ?? 4, (opts.size ?? 4) * 2.2,
        0.98, 0.93, 0.88, opts.alpha ?? 0.45, K.MIST, 0.6, 0);
    }
  }

  rubble(p, n, opts = {}) {
    for (let i = 0; i < n; i++) {
      const r = this.rocks.find((x) => !x.on);
      if (!r) return;
      r.on = true;
      r.p.copy(p).add(_v.set((rng() - 0.5) * 2, rng(), (rng() - 0.5) * 2).multiplyScalar(opts.spread ?? 2));
      const s = opts.speed ?? 8;
      r.v.set((rng() - 0.5) * s, (0.4 + rng()) * s * (opts.up ?? 0.8), (rng() - 0.5) * s);
      r.r.set(rng() * 6, rng() * 6, rng() * 6);
      r.w.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(8);
      r.s = (opts.size ?? 0.5) * (0.4 + rng() * 0.9);
      r.t = opts.life ?? 3;
      r.g = opts.grav ?? 22;
    }
  }

  // ---------------------------------------------------------------------------------------------
  decal(kind, pos, radius, color = '#ffb347') {
    const d = this.decals.find((x) => !x.active) ?? this.decals[0];
    d.active = true;
    d.kind = kind;
    d.mesh.visible = true;
    d.mesh.position.copy(pos);
    d.mesh.position.y += 0.12;
    d.mesh.rotation.set(0, 0, 0);
    d.mesh.scale.set(radius * 2, 1, radius * 2);
    d.mat.uniforms.uKind.value = kind;
    d.mat.uniforms.uFill.value = 0;
    d.mat.uniforms.uAlpha.value = 1;
    d.mat.uniforms.uColor.value.set(color);
    d.mat.uniforms.uInner.value = 0.5;
    return d;
  }

  freeDecal(d) {
    if (!d) return;
    d.active = false;
    d.mesh.visible = false;
  }

  // An expanding damaging ring on the ground. The game checks hits each tick.
  shockwave(pos, r0, r1, speed, dmg, color = '#ffd27a') {
    const d = this.decal(1, pos, r1, color);
    const s = { pos: pos.clone(), r: r0, r1, speed, dmg, decal: d, hit: false, y: pos.y };
    this.shocks.push(s);
    return s;
  }

  // ---------------------------------------------------------------------------------------------
  update(dt, time) {
    this.time = time;
    for (let i = this.shocks.length - 1; i >= 0; i--) {
      const s = this.shocks[i];
      s.r += s.speed * dt;
      s.decal.mat.uniforms.uFill.value = s.r / s.r1;
      s.decal.mat.uniforms.uAlpha.value = 1 - (s.r / s.r1) * 0.6;
      if (s.r >= s.r1) {
        this.freeDecal(s.decal);
        this.shocks.splice(i, 1);
      }
    }
    let n = 0;
    for (const r of this.rocks) {
      if (!r.on) continue;
      r.t -= dt;
      r.v.y -= r.g * dt;
      r.p.addScaledVector(r.v, dt);
      r.r.addScaledVector(r.w, dt);
      if (r.t <= 0 || r.p.y < -60) { r.on = false; continue; }
      _q.setFromEuler(_eu.set(r.r.x, r.r.y, r.r.z));
      _m.compose(r.p, _q, _s.set(r.s, r.s, r.s));
      this.debris.setMatrixAt(n++, _m);
    }
    this.debris.count = n;
    if (n) this.debris.instanceMatrix.needsUpdate = true;
  }

  upload() {
    this.soft.upload();
    this.glow.upload();
  }

  clearAll() {
    this.soft.clear();
    this.glow.clear();
    for (const d of this.decals) this.freeDecal(d);
    this.shocks.length = 0;
    for (const r of this.rocks) r.on = false;
    this.debris.count = 0;
    this.beam.visible = false;
    this.chain.visible = false;
    this.trail.visible = false;
  }

  setBeam(from, to, radius, alpha, warm = 0) {
    if (alpha <= 0.001) { this.beam.visible = false; return; }
    this.beam.visible = true;
    this.beam.position.copy(from);
    this.beam.lookAt(to);
    const l = from.distanceTo(to);
    this.beam.scale.set(radius, radius, l);
    this.beamMat.uniforms.uAlpha.value = alpha;
    this.beamMat.uniforms.uWarm.value = warm;
  }

  setChain(from, to, on) {
    this.chain.visible = on;
    if (!on) return;
    this.chain.position.copy(from);
    this.chain.lookAt(to);
    this.chain.scale.set(1, 1, Math.max(0.01, from.distanceTo(to)));
  }
}
