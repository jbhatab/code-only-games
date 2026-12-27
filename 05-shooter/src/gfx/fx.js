// Visual effects, simulated in the fixed tick (so step() advances them) and uploaded at draw time:
// particles (sparks stretched along velocity, fire, smoke lit by the slag, steam, rings), beams and tracers,
// glowing impact decals that cool, tumbling debris (the torn off machine parts), shell casings, dynamic lights,
// and the volumetric light shafts with dust.

import * as THREE from 'three';
import { U } from './shaderlib.js';
import { WALL_H, HALF } from '../sim/world.js';

const N = 2600;
const ADD = 0, ALPHA = 1;
// particle kinds: 0 glow, 1 spark, 2 smoke, 3 fire, 4 ring, 5 chip, 6 steam, 7 flare
const KIND_BATCH = [ADD, ADD, ALPHA, ADD, ADD, ALPHA, ALPHA, ADD];

const PVERT = /* glsl */`
attribute vec4 aPS; attribute vec4 aVT; attribute vec4 aCol; attribute vec4 aMisc;
varying vec4 vCol; varying vec2 vUv; varying float vKind; varying vec4 vMisc; varying float vHot; varying float vNear;
uniform vec3 uCamPos;
void main() {
  vec3 P = aPS.xyz; float size = aPS.w; float kind = aVT.w;
  vec3 toCam = normalize(uCamPos - P);
  vec3 corner;
  vec2 c = position.xy;
  if (kind > 0.5 && kind < 1.5) {
    // spark: stretch along velocity
    vec3 v = aVT.xyz; float sp = length(v);
    vec3 d = sp > 0.001 ? v / sp : vec3(0.0, 1.0, 0.0);
    vec3 side = normalize(cross(d, toCam) + vec3(1e-5));
    float len = max(size, sp * aMisc.w);
    corner = side * c.x * size * 0.5 + d * (c.y - 0.5) * len;
  } else {
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(1e-5, 0.0, 0.0));
    vec3 up = cross(toCam, right);
    if (kind > 3.5 && kind < 4.5 && aMisc.z > 0.5) { right = vec3(1.0, 0.0, 0.0); up = vec3(0.0, 0.0, 1.0); }
    float r = aMisc.y; float cr = cos(r), sr = sin(r);
    vec2 rc = vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr);
    corner = (right * rc.x + up * rc.y) * size;
  }
  vCol = aCol; vUv = c + 0.5; vKind = kind; vMisc = aMisc;
  // smoke picks up the glow of the pit
  vHot = clamp(1.0 - length(P.xz) / 14.0, 0.0, 1.0) * clamp(1.0 - P.y / 12.0, 0.0, 1.0);
  // soft volumes fade out as they reach the eye so a flame or a cloud never fills the screen
  float camD = length(uCamPos - P);
  vNear = (kind > 1.5 && kind < 3.5) || (kind > 5.5 && kind < 6.5) ? smoothstep(0.6, 3.0 + size, camD) : smoothstep(0.15, 0.6, camD);
  gl_Position = projectionMatrix * viewMatrix * vec4(P + corner, 1.0);
}`;
const PFRAG = /* glsl */`
varying vec4 vCol; varying vec2 vUv; varying float vKind; varying vec4 vMisc; varying float vHot; varying float vNear;
float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(p);
  float age = vMisc.x; float seed = vMisc.z;
  vec3 col = vCol.rgb; float a = vCol.a * vNear;
  int k = int(vKind + 0.5);
  if (k == 0) { a *= exp(-d * d * 4.0); }
  else if (k == 1) { float w = 1.0 - abs(p.x); a *= w * w * smoothstep(1.0, 0.6, abs(p.y)); col = mix(col, vec3(1.0, 0.95, 0.85) * 2.0, w * w * w * 0.6); }
  else if (k == 2 || k == 6) {
    float n = vn(p * 2.2 + seed * 17.0 + age * 1.5) * 0.6 + vn(p * 4.7 - seed * 9.0) * 0.4;
    a *= smoothstep(1.0, 0.25, d + (n - 0.5) * 0.7);
    if (k == 2) col = mix(col, col + vec3(0.55, 0.16, 0.03), vHot * (1.0 - p.y * 0.5) * 0.8);
    col *= 0.75 + n * 0.5;
  }
  else if (k == 3) {
    float n = vn(p * 3.0 + seed * 11.0 - vec2(0.0, age * 3.0));
    float m = smoothstep(1.0, 0.2, d + (n - 0.5) * 0.8);
    vec3 hot = mix(vec3(1.0, 0.95, 0.8) * 2.4, vec3(1.0, 0.45, 0.08) * 1.6, smoothstep(0.0, 0.35, age));
    hot = mix(hot, vec3(0.35, 0.06, 0.01), smoothstep(0.35, 0.9, age));
    col = hot * col; a *= m * (1.0 - smoothstep(0.6, 1.0, age));
  }
  else if (k == 4) { float r = smoothstep(0.08, 0.0, abs(d - 0.85)) ; a *= r; }
  else if (k == 5) { a *= step(max(abs(p.x), abs(p.y)), 0.7); }
  else if (k == 7) { float st = max(exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.0), exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.0)); a *= max(exp(-d * d * 6.0), st); }
  if (a < 0.003) discard;
  gl_FragColor = vec4(col * a, a);
}`;

const BVERT = /* glsl */`
attribute vec4 aA; attribute vec4 aB; attribute vec4 aCol; attribute vec4 aSt;
varying vec4 vCol; varying vec2 vUv; varying vec4 vSt; varying float vLen;
uniform vec3 uCamPos;
void main() {
  vec3 A = aA.xyz, B = aB.xyz;
  vec3 dir = B - A; float len = length(dir); dir /= max(len, 1e-4);
  vec3 mid = mix(A, B, position.y + 0.5);
  vec3 toCam = normalize(uCamPos - mid);
  vec3 side = normalize(cross(dir, toCam) + vec3(1e-6));
  float w = aA.w * mix(1.0, aB.w, position.y + 0.5);
  vec3 P = mid + side * position.x * w;
  vCol = aCol; vUv = position.xy + 0.5; vSt = aSt; vLen = len;
  gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.0);
}`;
const BFRAG = /* glsl */`
uniform float uTime;
varying vec4 vCol; varying vec2 vUv; varying vec4 vSt; varying float vLen;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float core = exp(-x * x * 9.0);
  float glow = exp(-x * x * 2.0) * 0.45;
  float a = (core + glow) * vCol.a;
  // style 1: ion beam ripples, 2: travelling streak
  if (vSt.x > 0.5 && vSt.x < 1.5) a *= 0.75 + 0.25 * sin(vUv.y * vLen * 3.0 - uTime * 40.0);
  if (vSt.x > 1.5) { float head = vSt.y; a *= smoothstep(head - 0.35, head, vUv.y) * step(vUv.y, head + 0.02); }
  vec3 c = mix(vCol.rgb, vec3(1.0, 1.0, 1.0) * 3.0, core * 0.4 * vSt.z);
  gl_FragColor = vec4(c * a, a);
}`;

export class Fx {
  constructor(view) {
    this.view = view;
    this.n = 0;
    this.f = {
      p: new Float32Array(N * 3), v: new Float32Array(N * 3), age: new Float32Array(N), life: new Float32Array(N),
      s0: new Float32Array(N), s1: new Float32Array(N), col: new Float32Array(N * 4), kind: new Uint8Array(N),
      grav: new Float32Array(N), drag: new Float32Array(N), rot: new Float32Array(N), rotv: new Float32Array(N), seed: new Float32Array(N), str: new Float32Array(N), flat: new Uint8Array(N),
    };
    this.beams = []; // {ax..bz, w0, w1, r,g,b,a, life, age, style}
    this.decals = []; this.decalHead = 0;
    this.debris = []; // {mesh, p, q, v, w, life, settle}
    this.shells = [];
    this.lightReq = [];
    this.time = 0;
    this.slideSparkT = 0;
    this.camShake = 0;
    this.vm = null; // viewmodel hooks
    this.muzzle = new THREE.Vector3();
    this.tmpV = new THREE.Vector3(); this.tmpQ = new THREE.Quaternion(); this.tmpQ2 = new THREE.Quaternion(); this.tmpA = new THREE.Vector3();
  }

  build() {
    const scene = this.view.scene;
    // particles: two instanced quads (additive and alpha)
    const quad = new THREE.PlaneGeometry(1, 1);
    this.batches = [];
    for (let b = 0; b < 2; b++) {
      const g = new THREE.InstancedBufferGeometry();
      g.index = quad.index; g.setAttribute('position', quad.attributes.position);
      const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(N * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
      const attrs = { aPS: mk(4), aVT: mk(4), aCol: mk(4), aMisc: mk(4) };
      for (const k in attrs) g.setAttribute(k, attrs[k]);
      g.instanceCount = 0;
      const mat = new THREE.ShaderMaterial({
        vertexShader: PVERT, fragmentShader: PFRAG, uniforms: { uCamPos: { value: new THREE.Vector3() } },
        transparent: true, depthWrite: false,
        blending: b === ADD ? THREE.CustomBlending : THREE.CustomBlending,
        blendSrc: THREE.OneFactor, blendDst: b === ADD ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      });
      const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = b === ADD ? 8 : 7;
      scene.add(m);
      this.batches.push({ g, attrs, mesh: m, n: 0, mat });
    }
    // beams
    const bq = new THREE.PlaneGeometry(1, 1);
    const bg = new THREE.InstancedBufferGeometry();
    bg.index = bq.index; bg.setAttribute('position', bq.attributes.position);
    const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(96 * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.battrs = { aA: mk(4), aB: mk(4), aCol: mk(4), aSt: mk(4) };
    for (const k in this.battrs) bg.setAttribute(k, this.battrs[k]);
    bg.instanceCount = 0;
    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: BVERT, fragmentShader: BFRAG, uniforms: { uCamPos: { value: new THREE.Vector3() }, uTime: U.uTime },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.beamMesh = new THREE.Mesh(bg, this.beamMat); this.beamMesh.frustumCulled = false; this.beamMesh.renderOrder = 9;
    this.beamGeo = bg;
    scene.add(this.beamMesh);

    // decals: oriented quads
    const dq = new THREE.PlaneGeometry(1, 1);
    const dmat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`
        attribute vec4 aD; varying vec2 vUv; varying vec4 vD;
        void main() { vUv = uv; vD = aD; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying vec4 vD;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main() {
          vec2 p = vUv * 2.0 - 1.0; float d = length(p);
          float ang = atan(p.y, p.x);
          float rag = 0.8 + 0.2 * sin(ang * 7.0 + vD.z * 30.0) * sin(ang * 3.0 + vD.z * 11.0);
          float scorch = smoothstep(1.0 * rag, 0.25, d) * 0.85;
          float hole = smoothstep(0.32, 0.2, d) * (1.0 - vD.w);
          float heat = vD.x;
          vec3 glow = mix(vec3(1.0, 0.3, 0.05), vec3(1.0, 0.85, 0.5), heat) * heat * heat * 5.0 * smoothstep(0.55, 0.0, d);
          float a = max(scorch * vD.y, hole);
          if (a < 0.01 && heat < 0.01) discard;
          vec3 c = mix(vec3(0.02, 0.018, 0.016), glow, clamp(heat * 1.5, 0.0, 1.0));
          gl_FragColor = vec4(c + glow * 0.5, max(a, heat * smoothstep(0.55, 0.0, d)));
        }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.decalMax = 140;
    this.decalMesh = new THREE.InstancedMesh(dq, dmat, this.decalMax);
    this.decalAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.decalMax * 4), 4);
    this.decalAttr.setUsage(THREE.DynamicDrawUsage);
    dq.setAttribute('aD', this.decalAttr);
    this.decalMesh.frustumCulled = false; this.decalMesh.count = 0; this.decalMesh.renderOrder = 3;
    scene.add(this.decalMesh);

    // dynamic lights
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 14, 2);
      l.layers.enableAll();
      scene.add(l);
      this.lights.push({ l, t: 0, life: 0, i0: 0, prio: 0 });
    }

    // shell casings
    this.buildVolumes();
  }

  buildVolumes() {
    const scene = this.view.scene;
    // turbine shaft: a slanted cylinder of light, beams carved by the spinning blades
    const len = 24;
    const cg = new THREE.CylinderGeometry(6.2, 6.6, len, 40, 1, true);
    cg.translate(0, -len / 2, 0);
    const shaftMat = new THREE.ShaderMaterial({
      uniforms: { uFanRot: U.uFanRot, uFanPos: U.uFanPos, uFanDir: U.uFanDir, uTime: U.uTime, uFanI: U.uFanI },
      vertexShader: /* glsl */`
        varying vec3 vW; varying vec3 vN;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform float uFanRot, uTime, uFanI; uniform vec3 uFanPos, uFanDir;
        varying vec3 vW; varying vec3 vN;
        void main() {
          vec3 v = normalize(cameraPosition - vW);
          float s = (uFanPos.y - vW.y) / max(-uFanDir.y, 0.05);
          vec3 q = vW - uFanDir * s;
          vec2 d = q.xz - uFanPos.xz; float r = length(d);
          float a = atan(d.y, d.x) - uFanRot;
          float blades = smoothstep(-0.2, 0.35, sin(a * 7.0 + r * 0.35));
          float fall = smoothstep(26.0, 2.0, s) * smoothstep(0.0, 2.0, s);
          float thick = pow(abs(dot(normalize(vN), v)), 1.5);
          float dust = 0.75 + 0.25 * sin(vW.y * 1.7 + uTime * 0.6 + vW.x * 0.5);
          float i = blades * fall * thick * dust * 0.06 * uFanI;
          vec3 c = vec3(1.0, 0.86, 0.66) * i;
          gl_FragColor = vec4(c, i);
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const shaft = new THREE.Mesh(cg, shaftMat);
    const up = new THREE.Vector3(0, -1, 0);
    shaft.quaternion.setFromUnitVectors(up, U.uFanDir.value);
    shaft.position.copy(U.uFanPos.value);
    shaft.renderOrder = 6; shaft.frustumCulled = false;
    scene.add(shaft);
    this.shaft = shaft;

    // the window light: a sheared box from the window into the hall
    const wg = new THREE.BoxGeometry(32, 8.2, 1, 1, 1, 1);
    const pos = wg.attributes.position;
    const wd = U.uWinDir.value;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      if (z > 0) { const t = 30; pos.setXYZ(i, pos.getX(i) + wd.x * t, pos.getY(i) + wd.y * t, wd.z * t); } else pos.setZ(i, 0);
    }
    wg.translate(0, 10.9, -HALF);
    wg.computeVertexNormals();
    const winMat = new THREE.ShaderMaterial({
      uniforms: { uWinDir: U.uWinDir, uTime: U.uTime, uWinI: U.uWinI },
      vertexShader: /* glsl */`
        varying vec3 vW; varying vec3 vN;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uWinDir; uniform float uTime, uWinI; varying vec3 vW; varying vec3 vN;
        void main() {
          float s = (vW.z + 22.0) / max(uWinDir.z, 0.05);
          vec3 q = vW - uWinDir * s;
          float mx = smoothstep(0.08, 0.3, abs(fract(q.x / 4.0) - 0.5) * 4.0);
          float my = smoothstep(0.06, 0.25, abs(fract((q.y - 6.8) / 2.7) - 0.5) * 2.0);
          float inside = smoothstep(16.0, 15.0, abs(q.x)) * smoothstep(6.8, 7.4, q.y) * smoothstep(15.0, 14.4, q.y);
          float fall = smoothstep(32.0, 0.0, s);
          vec3 v = normalize(cameraPosition - vW);
          float thick = pow(abs(dot(normalize(vN), v)), 1.2);
          float i = mx * my * inside * fall * thick * 0.045 * uWinI * (0.85 + 0.15 * sin(uTime * 0.3 + q.x));
          gl_FragColor = vec4(vec3(0.45, 0.68, 1.0) * i, i);
        }`,
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const win = new THREE.Mesh(wg, winMat);
    win.renderOrder = 6; win.frustumCulled = false;
    scene.add(win);

    // dust motes drifting through the light
    const nd = 420, dp = new Float32Array(nd * 3), ds = new Float32Array(nd);
    let s = 3;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < nd; i++) { dp[i * 3] = (rnd() - 0.5) * 42; dp[i * 3 + 1] = rnd() * 15; dp[i * 3 + 2] = (rnd() - 0.5) * 42; ds[i] = rnd(); }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    dg.setAttribute('aSeed', new THREE.BufferAttribute(ds, 1));
    const dm = new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uFanRot: U.uFanRot, uFanPos: U.uFanPos, uFanDir: U.uFanDir, uWinDir: U.uWinDir, uPx: { value: 1 } },
      vertexShader: /* glsl */`
        attribute float aSeed; uniform float uTime, uFanRot, uPx; uniform vec3 uFanPos, uFanDir, uWinDir;
        varying float vB;
        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.13 + aSeed * 40.0) * 1.5; p.z += cos(uTime * 0.11 + aSeed * 30.0) * 1.5;
          p.y = mod(p.y + uTime * (0.08 + aSeed * 0.1), 15.0);
          float s = (uFanPos.y - p.y) / max(-uFanDir.y, 0.05);
          vec3 q = p - uFanDir * s; float r = length(q.xz - uFanPos.xz);
          float inFan = smoothstep(6.2, 5.0, r);
          float sw = (p.z + 22.0) / max(uWinDir.z, 0.05); vec3 qw = p - uWinDir * sw;
          float inWin = smoothstep(16.0, 15.0, abs(qw.x)) * smoothstep(6.8, 7.5, qw.y) * smoothstep(15.0, 14.2, qw.y);
          vB = 0.05 + inFan * 0.9 + inWin * 0.45;
          vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(uPx * (1.2 + aSeed) * 14.0 / -mv.z, 1.0, 6.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        varying float vB;
        void main() { vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(c)) * vB; gl_FragColor = vec4(vec3(1.0, 0.92, 0.8) * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.dust = new THREE.Points(dg, dm); this.dust.frustumCulled = false; this.dust.renderOrder = 6;
    scene.add(this.dust);
  }

  // ---------- particle spawning ----------
  spawn(kind, x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav = 0, drag = 0, str = 0.03) {
    let i;
    if (this.n < N) i = this.n++;
    else i = (Math.random() * N) | 0; // overwrite a random one when full
    const f = this.f, i3 = i * 3, i4 = i * 4;
    f.p[i3] = x; f.p[i3 + 1] = y; f.p[i3 + 2] = z;
    f.v[i3] = vx; f.v[i3 + 1] = vy; f.v[i3 + 2] = vz;
    f.age[i] = 0; f.life[i] = life; f.s0[i] = s0; f.s1[i] = s1;
    f.col[i4] = r; f.col[i4 + 1] = g; f.col[i4 + 2] = b; f.col[i4 + 3] = a;
    f.kind[i] = kind; f.grav[i] = grav; f.drag[i] = drag; f.rot[i] = Math.random() * 6.28; f.rotv[i] = (Math.random() - 0.5) * 2;
    f.seed[i] = Math.random(); f.str[i] = str; f.flat[i] = 0;
    return i;
  }

  sparks(x, y, z, nx, ny, nz, n, speed, hot = 1, spread = 0.9) {
    for (let k = 0; k < n; k++) {
      let dx = nx + (Math.random() - 0.5) * 2 * spread, dy = ny + (Math.random() - 0.5) * 2 * spread + 0.3, dz = nz + (Math.random() - 0.5) * 2 * spread;
      const l = Math.hypot(dx, dy, dz) || 1, sp = speed * (0.35 + Math.random() * 0.9);
      const t = Math.random();
      this.spawn(1, x, y, z, dx / l * sp, dy / l * sp, dz / l * sp, 0.18 + Math.random() * 0.45, 0.035, 0.015,
        2.6 * hot, (1.1 - t * 0.4) * hot, 0.35 * hot * (1 - t), 1, 14, 1.2, 0.022);
    }
  }
  smoke(x, y, z, n, size, dark = 0.12, rise = 1.2, life = 1.8) {
    for (let k = 0; k < n; k++) {
      this.spawn(2, x + (Math.random() - 0.5) * size * 0.6, y + (Math.random() - 0.5) * size * 0.4, z + (Math.random() - 0.5) * size * 0.6,
        (Math.random() - 0.5) * 1.2, rise * (0.5 + Math.random()), (Math.random() - 0.5) * 1.2, life * (0.6 + Math.random() * 0.8), size * 0.5, size * 1.6,
        dark, dark * 0.95, dark * 0.92, 0.55, -0.3, 1.2);
    }
  }
  fire(x, y, z, n, size, speed = 2.5) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.28, e = Math.random() * 2 - 0.5, sp = speed * (0.4 + Math.random());
      this.spawn(3, x, y, z, Math.cos(a) * sp, e * sp + 1, Math.sin(a) * sp, 0.35 + Math.random() * 0.4, size * 0.5, size * 1.4, 1, 1, 1, 1, -1.5, 2.5);
    }
  }
  glow(x, y, z, size, r, g, b, life = 0.12, s1) { this.spawn(0, x, y, z, 0, 0, 0, life, size, s1 === undefined ? size * 1.3 : s1, r, g, b, 1); }
  ring(x, y, z, size, r, g, b, life = 0.35, flat = false) {
    const i = this.spawn(4, x, y, z, 0, 0, 0, life, size * 0.2, size, r, g, b, 1);
    this.f.seed[i] = flat ? 1 : 0;
  }
  chips(x, y, z, nx, ny, nz, n, speed) {
    for (let k = 0; k < n; k++) {
      const dx = nx + (Math.random() - 0.5) * 1.6, dy = ny + Math.random() * 1.2, dz = nz + (Math.random() - 0.5) * 1.6;
      const sp = speed * (0.4 + Math.random());
      this.spawn(5, x, y, z, dx * sp, dy * sp, dz * sp, 0.6 + Math.random() * 0.6, 0.04 + Math.random() * 0.04, 0.03, 0.08, 0.08, 0.09, 1, 16, 0.5);
    }
  }
  steam(x, y, z, n, size, vx = 0, vy = 2, vz = 0) {
    for (let k = 0; k < n; k++) {
      this.spawn(6, x, y, z, vx + (Math.random() - 0.5) * 1.5, vy * (0.6 + Math.random() * 0.6), vz + (Math.random() - 0.5) * 1.5, 0.9 + Math.random() * 0.9, size * 0.4, size * 1.8, 0.7, 0.75, 0.8, 0.28, -0.5, 1.6);
    }
  }
  explosion(x, y, z, scale = 1) {
    this.glow(x, y, z, 2.2 * scale, 3, 1.4, 0.5, 0.18, 3.5 * scale);
    this.fire(x, y, z, Math.round(14 * scale), 1.1 * scale, 4 * scale);
    this.sparks(x, y, z, 0, 0.6, 0, Math.round(26 * scale), 16 * scale, 1.2, 1.3);
    this.smoke(x, y + 0.3, z, Math.round(8 * scale), 1.6 * scale, 0.09, 1.6, 2.6);
    this.ring(x, y, z, 3.2 * scale, 2, 0.9, 0.4, 0.3);
    this.light(x, y + 0.5, z, 1, 0.55, 0.2, 60 * scale, 0.35, 2);
    this.camShake = Math.min(1.2, this.camShake + 0.25 * scale);
  }
  light(x, y, z, r, g, b, intensity, life, prio = 1) {
    // pick a free light or the weakest
    let best = null, bs = 1e9;
    for (const L of this.lights) {
      const rem = L.life > 0 ? (1 - L.t / L.life) * L.i0 * L.prio : 0;
      if (rem < bs) { bs = rem; best = L; }
    }
    if (bs > intensity * prio) return;
    best.l.position.set(x, y, z); best.l.color.setRGB(r, g, b);
    best.i0 = intensity; best.life = life; best.t = 0; best.prio = prio;
  }

  decal(x, y, z, nx, ny, nz, size, heat, box) {
    if (box && (box.kind === 'slag')) return;
    const d = this.decals[this.decalHead] || (this.decals[this.decalHead] = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, size: 0, heat: 0, age: 0, box: null, rot: 0, seed: 0, hole: 0 });
    this.decalHead = (this.decalHead + 1) % this.decalMax;
    d.x = x + nx * 0.01; d.y = y + ny * 0.01; d.z = z + nz * 0.01; d.nx = nx; d.ny = ny; d.nz = nz; d.size = size; d.heat = heat; d.age = 0;
    d.box = box && (box.kind === 'piston' || box.kind === 'bridge' || box.kind === 'grate') ? box : null; d.rot = Math.random() * 6.28; d.seed = Math.random(); d.hole = size < 0.4 ? 0 : 1;
    d.on = true;
  }

  beam(ax, ay, az, bx, by, bz, w0, w1, r, g, b, a, life, style = 0, white = 1) {
    let bm = null;
    for (const q of this.beams) if (!q.on) { bm = q; break; }
    if (!bm) { if (this.beams.length >= 96) return; bm = {}; this.beams.push(bm); }
    bm.on = true; bm.ax = ax; bm.ay = ay; bm.az = az; bm.bx = bx; bm.by = by; bm.bz = bz; bm.w0 = w0; bm.w1 = w1;
    bm.r = r; bm.g = g; bm.b = b; bm.a = a; bm.life = life; bm.age = 0; bm.style = style; bm.white = white;
  }

  addDebris(mesh, x, y, z, q, vx, vy, vz, big) {
    let d = null;
    for (const o of this.debris) if (!o.on) { d = o; break; }
    if (!d) { if (this.debris.length >= 260) { d = this.debris[(Math.random() * this.debris.length) | 0]; } else { d = { q: new THREE.Quaternion(), w: new THREE.Vector3() }; this.debris.push(d); } }
    d.on = true; d.mesh = mesh; d.x = x; d.y = y; d.z = z; d.vx = vx; d.vy = vy; d.vz = vz;
    d.q.set(q[0], q[1], q[2], q[3]);
    d.w.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 10);
    d.life = 9 + Math.random() * 4; d.age = 0; d.smoke = big ? 1.4 : 0.6; d.rest = false; d.sink = 0; d.big = big; d.heat = 1;
    d.sx = 1; d.sy = 1; d.sz = 1;
  }

  // ---------- events and the tick ----------
  tick(dt, game) {
    this.time += dt;
    const ev = game.events;
    for (let i = 0; i < game.nev; i++) this.onEvent(ev[i], game);
    this.simulate(dt, game);
  }

  muzzlePos(out) {
    if (this.vm) this.vm.muzzleWorld(out); else out.set(0, 0, 0);
    return out;
  }

  onEvent(e, game) {
    const p = game.player;
    switch (e.type) {
      case 'fire': {
        const m = this.muzzlePos(this.muzzle);
        if (e.x === 0) { this.glow(m.x, m.y, m.z, 0.25, 2.5, 1.3, 0.5, 0.05); this.light(m.x, m.y, m.z, 1, 0.6, 0.25, 9, 0.06, 0.5); }
        else if (e.x === 1) {
          this.light(m.x, m.y, m.z, 1, 0.5, 0.15, 22, 0.1, 1);
          for (let k = 0; k < 6; k++) { const f = p.forward([0, 0, 0]); this.spawn(3, m.x, m.y, m.z, f[0] * 6 + (Math.random() - 0.5) * 3, f[1] * 6 + Math.random() * 2, f[2] * 6 + (Math.random() - 0.5) * 3, 0.18, 0.12, 0.35, 1, 1, 1, 1, 0, 6); }
          this.smoke(m.x, m.y, m.z, 3, 0.4, 0.18, 0.8, 0.9);
        } else { this.light(m.x, m.y, m.z, 0.4, 0.75, 1, 14 + e.z * 30, 0.12, 1); this.steam(m.x, m.y, m.z, 4, 0.3, 0, 1, 0); }
        if (e.x === 0 && this.vm) this.vm.ejectShell(this, game);
        break;
      }
      case 'tracer': {
        const m = this.muzzlePos(this.muzzle);
        const w = Math.floor(e.i / 100);
        if (w === 0) this.beam(m.x, m.y, m.z, e.x, e.y, e.z, 0.03, 0.02, 2.4, 1.2, 0.45, 1, 0.07, 2, 1);
        else if (w === 1) { if (Math.random() < 0.6) this.beam(m.x, m.y, m.z, e.x, e.y, e.z, 0.035, 0.02, 2.2, 0.8, 0.25, 0.8, 0.09, 2, 0.6); }
        else {
          const c = game.arsenal.st[2];
          this.beam(m.x, m.y, m.z, e.x, e.y, e.z, 0.08, 0.13, 0.5, 1.1, 2.4, 1, 0.45, 1, 1);
          this.beam(m.x, m.y, m.z, e.x, e.y, e.z, 0.35, 0.5, 0.1, 0.35, 0.9, 0.6, 0.25, 0, 0);
          // ion sparkle along the beam
          const dx = e.x - m.x, dy = e.y - m.y, dz = e.z - m.z;
          for (let k = 0; k < 18; k++) { const t = Math.random(); this.spawn(0, m.x + dx * t, m.y + dy * t, m.z + dz * t, (Math.random() - 0.5), (Math.random() - 0.5) + 0.3, (Math.random() - 0.5), 0.4 + Math.random() * 0.4, 0.06, 0.02, 0.4, 0.9, 2.2, 1); }
        }
        break;
      }
      case 'impact': {
        const w = e.i;
        const box = e.ref;
        const steel = box && (box.surface === 'steel' || box.kind === 'piston');
        if (w === 0) { this.sparks(e.x, e.y, e.z, e.a, e.b, e.c, steel ? 7 : 4, 7, 1, 0.7); this.chips(e.x, e.y, e.z, e.a, e.b, e.c, steel ? 1 : 3, 3); this.decal(e.x, e.y, e.z, e.a, e.b, e.c, 0.22, 1, box); this.smoke(e.x + e.a * 0.1, e.y + e.b * 0.1, e.z + e.c * 0.1, 1, 0.35, steel ? 0.2 : 0.32, 0.4, 0.8); }
        else if (w === 1) { this.sparks(e.x, e.y, e.z, e.a, e.b, e.c, 3, 6, 1.2, 0.8); this.decal(e.x, e.y, e.z, e.a, e.b, e.c, 0.3, 1, box); if (Math.random() < 0.3) this.smoke(e.x, e.y, e.z, 1, 0.4, 0.25, 0.3, 0.6); }
        else {
          this.sparks(e.x, e.y, e.z, e.a, e.b, e.c, 8, 9, 1, 0.8);
          this.glow(e.x, e.y, e.z, 0.6, 1.5, 0.6, 0.2, 0.12);
          this.decal(e.x, e.y, e.z, e.a, e.b, e.c, 0.45, 1, box);
        }
        break;
      }
      case 'hit': {
        this.sparks(e.x, e.y, e.z, e.a, e.b, e.c, 6, 8, 1.3, 1.0);
        this.chips(e.x, e.y, e.z, e.a, e.b, e.c, 2, 4);
        this.glow(e.x, e.y, e.z, 0.3, 1.5, 0.65, 0.2, 0.05);
        break;
      }
      case 'crit': this.glow(e.x, e.y, e.z, 0.55, 2, 1.1, 0.4, 0.08); this.sparks(e.x, e.y, e.z, 0, 1, 0, 6, 6, 1.5, 1); break;
      case 'detach': {
        const en = e.ref, pi = e.i;
        const pd = en.T.parts[pi];
        const q = [en.pq[pi * 4], en.pq[pi * 4 + 1], en.pq[pi * 4 + 2], en.pq[pi * 4 + 3]];
        const big = en.typeName === 'smelter' || en.T.boss;
        this.addDebris(pd.mesh, e.x, e.y, e.z, q, e.a, e.b, e.c, big);
        const last = this.debris.find((d) => d.on && d.mesh === pd.mesh && d.x === e.x && d.y === e.y);
        if (last && en.pscl) { last.sx = en.pscl[pi * 3]; last.sy = en.pscl[pi * 3 + 1]; last.sz = en.pscl[pi * 3 + 2]; if (pd.mesh === 'heartStream' || pd.mesh === 'heartCable') last.on = false; }
        this.sparks(e.x, e.y, e.z, 0, 1, 0, 5, 6, 1.2, 1.2);
        break;
      }
      case 'kill': {
        const en = e.ref;
        const s = en.T.boss ? 3 : en.typeName === 'smelter' ? 1.6 : en.typeName === 'tick' ? 0.6 : en.typeName === 'lancer' ? 1.2 : 0.9;
        this.explosion(e.x, e.y, e.z, s);
        if (!en.T.flyer) this.decal(en.x, en.y + 0.02, en.z, 0, 1, 0, 1.6 * s, 0.6, null);
        break;
      }
      case 'break': this.sparks(e.x, e.y, e.z, 0, 1, 0, 10, 8, 1.2, 1.2); this.smoke(e.x, e.y, e.z, 2, 0.6, 0.12, 1, 1.4); this.glow(e.x, e.y, e.z, 0.8, 2.5, 1.2, 0.4, 0.1); break;
      case 'shot': {
        const pr = e.ref;
        if (pr.kind === 'bolt') this.glow(e.x, e.y, e.z, 0.45, 3, 1.2, 0.35, 0.08);
        else { this.glow(e.x, e.y, e.z, 0.7, 3, 1.1, 0.3, 0.15); this.fire(e.x, e.y, e.z, 4, 0.4, 2); }
        break;
      }
      case 'splash': {
        this.glow(e.x, e.y + 0.2, e.z, 1.6, 3, 1.1, 0.3, 0.2);
        for (let k = 0; k < 18; k++) { const a = Math.random() * 6.28, sp = 2 + Math.random() * 5; this.spawn(1, e.x, e.y + 0.1, e.z, Math.cos(a) * sp, 3 + Math.random() * 5, Math.sin(a) * sp, 0.5 + Math.random() * 0.5, 0.09, 0.05, 3, 1.1, 0.25, 1, 18, 0.5, 0.03); }
        this.steam(e.x, e.y + 0.2, e.z, 4, 0.8);
        this.light(e.x, e.y + 0.6, e.z, 1, 0.45, 0.12, 30, 0.4, 1.5);
        break;
      }
      case 'beam': {
        const en = e.ref;
        const ex = e.x + e.a, ey = e.y + e.b, ez = e.z + e.c;
        this.beam(e.x, e.y, e.z, ex, ey, ez, 0.18, 0.28, 0.8, 1.2, 2.6, 1, 0.35, 1, 1);
        this.beam(e.x, e.y, e.z, ex, ey, ez, 0.7, 1.0, 0.2, 0.4, 1.0, 0.7, 0.25, 0, 0);
        this.sparks(ex, ey, ez, 0, 1, 0, 14, 10, 1, 1);
        this.glow(ex, ey, ez, 1.2, 1.2, 1.8, 3, 0.2);
        this.light(ex, ey + 0.4, ez, 0.5, 0.75, 1, 40, 0.3, 2);
        this.decal(ex, ey, ez, 0, 1, 0, 0.8, 1, null);
        break;
      }
      case 'torch': {
        const en = e.ref;
        for (let k = 0; k < 18; k++) {
          const sp = 7 + Math.random() * 5;
          const a = (Math.random() - 0.5) * 0.7;
          const c = Math.cos(en.yaw + a), s = Math.sin(en.yaw + a);
          this.spawn(3, e.x + e.a * 0.6, e.y, e.z + e.c * 0.6, s * sp, (Math.random() - 0.3) * 2, c * sp, 0.35 + Math.random() * 0.2, 0.15, 0.7, 0.7, 0.85, 1.4, 1, 0, 2.5);
        }
        this.light(e.x + e.a * 1.5, e.y, e.z + e.c * 1.5, 0.5, 0.8, 1, 35, 0.5, 2);
        break;
      }
      case 'land': if (e.ref && e.ref.T) { this.smoke(e.x, e.y + 0.1, e.z, 3, 0.8 * (e.a || 1), 0.22, 0.4, 1.0); } else if (e.a > 0.4) { this.smoke(e.x, e.y + 0.05, e.z, 3, 0.7, 0.25, 0.3, 0.8); } break;
      case 'step': if (e.a >= 0.6) { this.smoke(e.x, e.y + 0.05, e.z, 1, 0.5 * e.a, 0.24, 0.3, 0.7); } break;
      case 'leap': this.smoke(e.x, e.y + 0.1, e.z, 2, 0.5, 0.2, 0.5, 0.7); break;
      case 'hop': this.fire(e.x, e.y + 0.3, e.z, 6, 0.5, 3); this.steam(e.x, e.y + 0.3, e.z, 4, 0.8, 0, -1, 0); break;
      case 'spawn': {
        const en = e.ref;
        if (en.T.flyer) this.steam(e.x, e.y + 1, e.z, 6, 1);
        else if (!en.T.boss) { this.sparks(e.x, e.y + 1.5, e.z, 0, 0.2, 0, 10, 6, 1, 1.2); this.steam(e.x, e.y + 0.5, e.z, 5, 0.9); }
        break;
      }
      case 'dash': this.steam(p.x, p.y + 0.6, p.z, 3, 0.5, -e.a * 4, 0.2, -e.c * 4); break;
      case 'djump': for (let k = 0; k < 10; k++) { const a = k / 10 * 6.28; this.spawn(0, p.x + Math.cos(a) * 0.3, p.y + 0.05, p.z + Math.sin(a) * 0.3, Math.cos(a) * 3, -1.5, Math.sin(a) * 3, 0.3, 0.25, 0.05, 0.4, 0.9, 2.2, 1); } this.ring(p.x, p.y + 0.05, p.z, 1.6, 0.4, 0.9, 2, 0.3, true); break;
      case 'pad': this.ring(e.x, e.y + 0.2, e.z, 3, 0.4, 1, 2.5, 0.4, true); this.steam(e.x, e.y + 0.2, e.z, 8, 0.9, 0, 4, 0); this.light(e.x, e.y + 1, e.z, 0.4, 0.7, 1, 20, 0.3, 1); break;
      case 'slagbounce': this.glow(p.x, p.y, p.z, 1.4, 3, 1.1, 0.3, 0.2); this.steam(p.x, p.y, p.z, 8, 1); for (let k = 0; k < 14; k++) { const a = Math.random() * 6.28; this.spawn(1, p.x, p.y, p.z, Math.cos(a) * 4, 4 + Math.random() * 4, Math.sin(a) * 4, 0.6, 0.08, 0.04, 3, 1.1, 0.25, 1, 18, 0.4, 0.03); } break;
      case 'pickup': {
        const cool = e.a === 0;
        this.glow(e.x, e.y, e.z, 1.0, cool ? 0.6 : 2.4, cool ? 1.4 : 1.0, cool ? 3 : 0.3, 0.2);
        this.ring(e.x, e.y, e.z, 1.2, cool ? 0.5 : 2, cool ? 1.2 : 0.8, cool ? 2.6 : 0.3, 0.25);
        break;
      }
      case 'reshape': {
        const w = game.world;
        for (const pb of w.pistons) this.steam((pb.x0 + pb.x1) / 2, 0.2, (pb.z0 + pb.z1) / 2, 10, 1.4, 0, 2.5, 0);
        break;
      }
      case 'bossin': for (let k = 0; k < 30; k++) this.spawn(1, (Math.random() - 0.5) * 12, WALL_H, (Math.random() - 0.5) * 12, 0, -2 - Math.random() * 6, 0, 1.2, 0.08, 0.04, 2.5, 1, 0.3, 1, 18, 0.2, 0.03); break;
      case 'ventbreak': { const en = e.ref; this.camShake = 1; break; }
      case 'phase2': this.ring(e.x, e.y, e.z, 14, 2.5, 1.2, 0.5, 0.6); this.explosion(e.x, e.y, e.z, 2.2); break;
      case 'explode': this.explosion(e.x, e.y, e.z, e.a || 1); break;
      case 'bossdead': this.explosion(e.x, e.y, e.z, 4); this.ring(e.x, e.y, e.z, 30, 3, 1.6, 0.8, 0.9); this.camShake = 2; break;
      case 'vent': case 'overheat': { if (this.vm) this.vm.ventSteam(this); break; }
    }
  }

  simulate(dt, game) {
    const f = this.f, w = game.world;
    // particles
    for (let i = 0; i < this.n; i++) {
      f.age[i] += dt;
      if (f.age[i] >= f.life[i]) {
        // swap with last
        const j = --this.n;
        if (i !== j) this.copyP(j, i);
        i--; continue;
      }
      const i3 = i * 3;
      const dr = Math.max(0, 1 - f.drag[i] * dt);
      f.v[i3] *= dr; f.v[i3 + 1] = (f.v[i3 + 1] - f.grav[i] * dt) * dr; f.v[i3 + 2] *= dr;
      f.p[i3] += f.v[i3] * dt; f.p[i3 + 1] += f.v[i3 + 1] * dt; f.p[i3 + 2] += f.v[i3 + 2] * dt;
      f.rot[i] += f.rotv[i] * dt;
      // sparks and chips bounce on the floor
      if ((f.kind[i] === 1 || f.kind[i] === 5) && f.p[i3 + 1] < 0.02 && f.v[i3 + 1] < 0 && Math.abs(f.p[i3]) > 5 && Math.abs(f.p[i3 + 2]) > 1.3) {
        f.p[i3 + 1] = 0.02; f.v[i3 + 1] *= -0.35; f.v[i3] *= 0.6; f.v[i3 + 2] *= 0.6;
      }
    }
    // beams
    for (const b of this.beams) if (b.on) { b.age += dt; if (b.age >= b.life) b.on = false; }
    // decals cool and ride moving boxes
    for (const d of this.decals) {
      if (!d || !d.on) continue;
      d.age += dt; d.heat = Math.max(0, d.heat - dt * 0.9);
      if (d.box) { d.x += d.box.dx; d.y += d.box.dy; d.z += d.box.dz; }
      if (d.age > 30) d.on = false;
    }
    // debris
    for (const d of this.debris) {
      if (!d.on) continue;
      d.age += dt; d.heat = Math.max(0, d.heat - dt * 0.35);
      if (!d.rest) {
        d.vy -= 20 * dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        const ang = d.w.length() * dt;
        if (ang > 0) { this.tmpA.copy(d.w).normalize(); this.tmpQ2.setFromAxisAngle(this.tmpA, ang); d.q.premultiply(this.tmpQ2); }
        const gy = w.groundAt(d.x, d.z, d.y + 0.5);
        const r = d.big ? 0.4 : 0.15;
        if (d.y < gy + r) {
          d.y = gy + r;
          if (w.lastGround && w.lastGround.slag) { d.sink = 1; d.rest = true; this.steam(d.x, gy, d.z, 3, 0.6); this.glow(d.x, gy + 0.2, d.z, 0.8, 3, 1.1, 0.3, 0.2); }
          else if (Math.abs(d.vy) > 2.5) {
            d.vy = -d.vy * 0.38; d.vx *= 0.6; d.vz *= 0.6; d.w.multiplyScalar(0.6);
            this.sparks(d.x, gy + 0.05, d.z, 0, 1, 0, 3, 4, 1, 1);
            if (game) game.emit('clank', d.x, gy, d.z, d.big ? 1 : 0.4, 0, 0, null);
          } else { d.rest = true; d.vy = 0; }
        }
        if (Math.abs(d.x) > HALF - 0.3) { d.vx = -d.vx * 0.4; d.x = Math.sign(d.x) * (HALF - 0.3); }
        if (Math.abs(d.z) > HALF - 0.3) { d.vz = -d.vz * 0.4; d.z = Math.sign(d.z) * (HALF - 0.3); }
        d.smoke -= dt;
        if (d.smoke > 0 && Math.random() < dt * 30) this.spawn(2, d.x, d.y, d.z, 0, 0.5, 0, 0.9, 0.12, 0.5, 0.08, 0.075, 0.07, 0.6, -0.4, 1.5);
        if (d.heat > 0.4 && Math.random() < dt * 20) this.spawn(1, d.x, d.y, d.z, (Math.random() - 0.5) * 2, Math.random() * 2, (Math.random() - 0.5) * 2, 0.3, 0.03, 0.01, 2.5, 1, 0.3, 1, 10, 1, 0.02);
      } else {
        if (d.age > d.life - 1.5 || d.sink) d.y -= dt * (d.sink ? 0.6 : 0.4);
        if (d.age > d.life || (d.sink && d.age > 3)) d.on = false;
        if (Math.random() < dt * 0.6 && d.age < 6) this.spawn(2, d.x, d.y + 0.1, d.z, 0, 0.4, 0, 1.4, 0.12, 0.7, 0.07, 0.065, 0.06, 0.4, -0.3, 1.2);
      }
    }
    // shell casings
    for (const s of this.shells) {
      if (!s.on) continue;
      s.age += dt;
      s.vy -= 18 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.rot += s.rv * dt;
      const gy = w.groundAt(s.x, s.z, s.y + 0.3);
      if (s.y < gy + 0.02) { s.y = gy + 0.02; if (Math.abs(s.vy) > 1) { s.vy = -s.vy * 0.4; s.vx *= 0.6; s.vz *= 0.6; s.rv *= 0.5; if (game && !s.tinked) { s.tinked = true; game.emit('tink', s.x, s.y, s.z, 0, 0, 0, null); } } else { s.vy = 0; s.vx *= 0.9; s.vz *= 0.9; } }
      if (s.age > 4) s.on = false;
    }
    // lights
    for (const L of this.lights) {
      if (L.life <= 0) { L.l.intensity = 0; continue; }
      L.t += dt;
      const k = Math.max(0, 1 - L.t / L.life);
      L.l.intensity = L.i0 * k * k;
      if (L.t >= L.life) { L.life = 0; L.l.intensity = 0; }
    }
    // sliding sparks from the boots
    const p = game.player;
    if (p.sliding && p.grounded && p.speedH > 5) {
      this.slideSparkT -= dt;
      if (this.slideSparkT <= 0) {
        this.slideSparkT = 0.03;
        const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
        this.spawn(1, p.x + fx * 0.6, p.y + 0.05, p.z + fz * 0.6, -p.vx * 0.3 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2.5, -p.vz * 0.3 + (Math.random() - 0.5) * 3, 0.3, 0.03, 0.01, 2.4, 1.1, 0.35, 1, 14, 1, 0.025);
      }
    }
    // boss pour streams: droplets and splashes
    const b = game.bossCtl;
    if (game.boss && game.boss.alive) {
      for (let a = 0; a < 2; a++) {
        if (b.pourAmt[a] < 0.3) continue;
        const L = b.ladle[a];
        const gy = L[1] - b.streamLen[a];
        if (Math.random() < dt * 40) { const ang = Math.random() * 6.28, sp = 2 + Math.random() * 4; this.spawn(1, L[0], gy + 0.1, L[2], Math.cos(ang) * sp, 3 + Math.random() * 4, Math.sin(ang) * sp, 0.5, 0.1, 0.05, 3, 1.1, 0.3, 1, 18, 0.5, 0.03); }
        if (Math.random() < dt * 8) this.steam(L[0], gy + 0.3, L[2], 1, 1.2);
        if (Math.random() < dt * 30) this.spawn(0, L[0] + (Math.random() - 0.5) * 0.4, L[1] - Math.random() * b.streamLen[a], L[2] + (Math.random() - 0.5) * 0.4, 0, -6, 0, 0.25, 0.25, 0.1, 3, 1.2, 0.3, 1);
      }
      if (b.beamOn && b.beamO) {
        const ex = b.beamO[0] + b.beamD[0] * b.beamLen, ey = b.beamO[1] + b.beamD[1] * b.beamLen, ez = b.beamO[2] + b.beamD[2] * b.beamLen;
        if (Math.random() < dt * 40) this.sparks(ex, ey, ez, 0, 1, 0, 2, 8, 1.2, 1);
        if (Math.random() < dt * 10) this.decal(ex, ey + 0.01, ez, 0, 1, 0, 0.9, 1, null);
      }
    }
    // smelter crucible glow drips, welder torch idle flame
    for (const e of game.enemies.list) {
      if (e.typeName === 'welder' && e.groups.torch.alive && Math.random() < dt * 12) {
        const i = 7; // torch part
        const o = i * 3;
        this.spawn(3, e.pb[o], e.pb[o + 1], e.pb[o + 2], (Math.random() - 0.5) * 0.4, 0.8, (Math.random() - 0.5) * 0.4, 0.2, 0.05, 0.12 + e.glow * 0.2, 0.6, 0.8, 1.4, 1, -1, 2);
      }
      if (e.typeName === 'smelter' && e.groups.crucible.alive && Math.random() < dt * 4) {
        const o = 4 * 3;
        this.spawn(0, e.pp[o], e.pp[o + 1] + 0.4, e.pp[o + 2], 0, 0.5, 0, 0.5, 0.5, 0.8, 1.8, 0.6, 0.15, 0.6);
      }
      if ((e.typeName === 'hornet' && e.crash) || (e.hp < e.maxHp * 0.35 && !e.T.boss)) {
        if (Math.random() < dt * 14) this.spawn(2, e.cx, e.cy + 0.3, e.cz, 0, 1, 0, 1.2, 0.2, 0.7, 0.07, 0.065, 0.06, 0.6, -0.3, 1.2);
      }
    }
    this.camShake = Math.max(0, this.camShake - dt * 3);
  }

  copyP(j, i) {
    const f = this.f;
    for (const k of ['p', 'v']) { f[k][i * 3] = f[k][j * 3]; f[k][i * 3 + 1] = f[k][j * 3 + 1]; f[k][i * 3 + 2] = f[k][j * 3 + 2]; }
    f.col[i * 4] = f.col[j * 4]; f.col[i * 4 + 1] = f.col[j * 4 + 1]; f.col[i * 4 + 2] = f.col[j * 4 + 2]; f.col[i * 4 + 3] = f.col[j * 4 + 3];
    f.age[i] = f.age[j]; f.life[i] = f.life[j]; f.s0[i] = f.s0[j]; f.s1[i] = f.s1[j]; f.kind[i] = f.kind[j]; f.grav[i] = f.grav[j];
    f.drag[i] = f.drag[j]; f.rot[i] = f.rot[j]; f.rotv[i] = f.rotv[j]; f.seed[i] = f.seed[j]; f.str[i] = f.str[j]; f.flat[i] = f.flat[j];
  }

  // ---------- upload for drawing ----------
  draw(game, camPos, machines) {
    const f = this.f;
    for (const b of this.batches) { b.n = 0; b.mat.uniforms.uCamPos.value.copy(camPos); }
    const put = (bi, x, y, z, size, vx, vy, vz, kind, r, g, bl, a, age, rot, seed, str) => {
      const B = this.batches[bi];
      if (B.n >= N) return;
      const o = B.n * 4, A = B.attrs;
      A.aPS.array[o] = x; A.aPS.array[o + 1] = y; A.aPS.array[o + 2] = z; A.aPS.array[o + 3] = size;
      A.aVT.array[o] = vx; A.aVT.array[o + 1] = vy; A.aVT.array[o + 2] = vz; A.aVT.array[o + 3] = kind;
      A.aCol.array[o] = r; A.aCol.array[o + 1] = g; A.aCol.array[o + 2] = bl; A.aCol.array[o + 3] = a;
      A.aMisc.array[o] = age; A.aMisc.array[o + 1] = rot; A.aMisc.array[o + 2] = seed; A.aMisc.array[o + 3] = str;
      B.n++;
    };
    for (let i = 0; i < this.n; i++) {
      const k = f.kind[i], t = f.age[i] / f.life[i];
      const size = f.s0[i] + (f.s1[i] - f.s0[i]) * t;
      let a = f.col[i * 4 + 3];
      if (k === 2 || k === 6) a *= Math.min(1, t * 6) * (1 - t);
      else if (k === 0 || k === 4 || k === 7) a *= 1 - t;
      else if (k === 1) a *= 1 - t * t;
      else if (k === 5) a *= 1 - Math.max(0, t - 0.7) / 0.3;
      put(KIND_BATCH[k], f.p[i * 3], f.p[i * 3 + 1], f.p[i * 3 + 2], size, f.v[i * 3], f.v[i * 3 + 1], f.v[i * 3 + 2], k,
        f.col[i * 4], f.col[i * 4 + 1], f.col[i * 4 + 2], a, t, f.rot[i], k === 4 ? f.seed[i] : f.seed[i], f.str[i]);
    }
    // enemy projectiles as hot streaks and blobs
    for (const pr of game.projectiles.pool) {
      if (!pr.on) continue;
      if (pr.kind === 'bolt') {
        put(ADD, pr.x, pr.y, pr.z, 0.16, pr.vx, pr.vy, pr.vz, 1, 3, 1.1, 0.3, 1, 0, 0, 0, 0.03);
        put(ADD, pr.x, pr.y, pr.z, 0.55, 0, 0, 0, 0, 2.4, 0.7, 0.15, 0.7, 0, 0, 0, 0);
      } else {
        put(ADD, pr.x, pr.y, pr.z, 0.55, 0, 0, 0, 3, 1, 1, 1, 1, 0.15, this.time * 3, pr.id * 0.1, 0);
        put(ADD, pr.x, pr.y, pr.z, 1.3, 0, 0, 0, 0, 2.6, 0.9, 0.2, 0.6, 0, 0, 0, 0);
      }
    }
    // puddles glow
    for (const pd of game.world.puddles) {
      const k = Math.min(1, pd.t / 1.0);
      put(ADD, pd.x, pd.y + 0.05, pd.z, pd.r * 1.3, 0, 0, 0, 4, 2.5 * k, 0.8 * k, 0.15 * k, 0.8, 0.5, 0, 1, 0);
    }
    for (const b of this.batches) {
      b.g.instanceCount = b.n; b.mesh.visible = b.n > 0;
      if (b.n) for (const k in b.attrs) { b.attrs[k].needsUpdate = true; b.attrs[k].clearUpdateRanges(); b.attrs[k].addUpdateRange(0, b.n * 4); }
    }

    // beams: transient + state driven (lancer sights, boss beam)
    let nb = 0;
    const BA = this.battrs;
    const putBeam = (ax, ay, az, bx, by, bz, w0, w1, r, g, b, a, style, head, white) => {
      if (nb >= 96) return;
      const o = nb * 4;
      BA.aA.array[o] = ax; BA.aA.array[o + 1] = ay; BA.aA.array[o + 2] = az; BA.aA.array[o + 3] = w0;
      BA.aB.array[o] = bx; BA.aB.array[o + 1] = by; BA.aB.array[o + 2] = bz; BA.aB.array[o + 3] = w1 / Math.max(w0, 1e-4);
      BA.aCol.array[o] = r; BA.aCol.array[o + 1] = g; BA.aCol.array[o + 2] = b; BA.aCol.array[o + 3] = a;
      BA.aSt.array[o] = style; BA.aSt.array[o + 1] = head; BA.aSt.array[o + 2] = white; BA.aSt.array[o + 3] = 0;
      nb++;
    };
    for (const b of this.beams) {
      if (!b.on) continue;
      const t = b.age / b.life;
      if (b.style === 2) putBeam(b.ax, b.ay, b.az, b.bx, b.by, b.bz, b.w0, b.w1, b.r, b.g, b.b, b.a, 2, Math.min(1.2, t * 1.6 + 0.3), b.white);
      else putBeam(b.ax, b.ay, b.az, b.bx, b.by, b.bz, b.w0 * (1 - t * 0.5), b.w1 * (1 - t * 0.5), b.r, b.g, b.b, b.a * (1 - t) * (1 - t), b.style, 0, b.white);
    }
    for (const e of game.enemies.list) {
      if (e.typeName === 'lancer' && e.state === 'charge') {
        const o = 1 * 3;
        const hx = e.pp[o] + Math.sin(e.yaw) * 1.0, hy = e.pp[o + 1], hz = e.pp[o + 2] + Math.cos(e.yaw) * 1.0;
        let dx = e.aimX - hx, dy = e.aimY - hy, dz = e.aimZ - hz; const d = Math.hypot(dx, dy, dz) || 1;
        dx /= d; dy /= d; dz /= d;
        const L = Math.min(60, d + 3);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 30);
        const k = e.charge;
        putBeam(hx, hy, hz, hx + dx * L, hy + dy * L, hz + dz * L, 0.02 + k * 0.05, 0.02 + k * 0.05, 1.2, 1.6, 3, 0.5 + k * 0.5 * pulse, 0, 0, k);
      }
    }
    const bc = game.bossCtl;
    if (game.boss && game.boss.alive && bc.beamOn && bc.beamO) {
      const o = bc.beamO, dd = bc.beamD, L = bc.beamLen;
      const fl = 0.85 + 0.15 * Math.sin(this.time * 50);
      putBeam(o[0], o[1], o[2], o[0] + dd[0] * L, o[1] + dd[1] * L, o[2] + dd[2] * L, 0.35 * fl, 0.5 * fl, 3, 0.9, 0.3, 1, 1, 0, 1);
      putBeam(o[0], o[1], o[2], o[0] + dd[0] * L, o[1] + dd[1] * L, o[2] + dd[2] * L, 1.4, 2, 1.2, 0.3, 0.1, 0.5, 0, 0, 0);
    }
    this.beamGeo.instanceCount = nb; this.beamMesh.visible = nb > 0;
    this.beamMat.uniforms.uCamPos.value.copy(camPos);
    if (nb) for (const k in BA) BA[k].needsUpdate = true;

    // decals
    let nd = 0;
    const M = this._M || (this._M = new THREE.Matrix4()), Q = this.tmpQ, P = this.tmpV, S = this._S || (this._S = new THREE.Vector3()),
      Z = this._Z || (this._Z = new THREE.Vector3(0, 0, 1)), Nn = this._N || (this._N = new THREE.Vector3()), R = this._R || (this._R = new THREE.Quaternion());
    for (const d of this.decals) {
      if (!d || !d.on) continue;
      Nn.set(d.nx, d.ny, d.nz);
      Q.setFromUnitVectors(Z, Nn); R.setFromAxisAngle(Z, d.rot); Q.multiply(R);
      P.set(d.x, d.y, d.z); S.set(d.size, d.size, 1);
      M.compose(P, Q, S);
      this.decalMesh.setMatrixAt(nd, M);
      const fade = d.age > 26 ? 1 - (d.age - 26) / 4 : 1;
      const a = this.decalAttr.array, o = nd * 4;
      a[o] = d.heat; a[o + 1] = fade; a[o + 2] = d.seed; a[o + 3] = 1 - d.hole;
      nd++;
    }
    this.decalMesh.count = nd; this.decalMesh.visible = nd > 0;
    if (nd) { this.decalMesh.instanceMatrix.needsUpdate = true; this.decalAttr.needsUpdate = true; }

    // debris and shell casings go through the machine instancer
    for (const d of this.debris) {
      if (!d.on) continue;
      machines.push(d.mesh, d.x, d.y, d.z, d.q.x, d.q.y, d.q.z, d.q.w, d.sx, d.sy, d.sz, 0, 0, d.heat * 0.8, 0.9);
    }
    for (const s of this.shells) {
      if (!s.on) continue;
      this.tmpQ.setFromEuler((this._E || (this._E = new THREE.Euler())).set(s.rot, s.rot * 0.7, 0));
      machines.push(s.mesh || 'shell', s.x, s.y, s.z, this.tmpQ.x, this.tmpQ.y, this.tmpQ.z, this.tmpQ.w, 1, 1, 1, 0, 0, Math.max(0, 1 - s.age * 1.5), 0);
    }
    this.dust.material.uniforms.uPx.value = this.view.renderer.getPixelRatio() * this.view.scale;
  }
}
