// The water itself: background volume and surface, sun shafts, marine snow,
// and the per-frame depth grading (fog, extinction, exposure).
import * as THREE from 'three';
import { U, GLSL_COMMON, GLSL_FRAG, waterColorAt, isPhone } from './gfx.js';
import { clamp, smoothstep, makeRng } from './util.js';

const SUNDIR = 'normalize(vec3(0.25, 1.0, 0.15))';

export function makeDome() {
  const geo = new THREE.SphereGeometry(600, 32, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying vec3 vW;
      void main() {
        vec3 dir = normalize(vW - uCamPos);
        vec3 col = fogColor(dir);
        if (dir.y > 0.02) {
          float t = max(-uCamPos.y, 0.0) / dir.y;
          vec3 sp = uCamPos + dir * t;
          float win = smoothstep(0.56, 0.74, dir.y);
          vec2 uv = sp.xz * 0.035;
          float r = texture2D(uNoiseTex, uv + uTime * 0.008).r * 0.6 + texture2D(uNoiseTex, uv * 2.7 - uTime * 0.013).g * 0.4;
          float c = texture2D(uCaustic, sp.xz * 0.018 + vec2(uTime * 0.006, uTime * 0.004)).r;
          vec3 inside = vec3(0.75, 0.95, 0.92) * 1.5 * (0.7 + 0.6 * r) + c * 0.9;
          vec3 outside = uFogHoriz * 0.9 * (0.8 + 0.4 * r);
          vec3 surf = mix(outside, inside, win);
          vec3 sd = ${SUNDIR};
          float s = max(dot(dir, sd), 0.0);
          surf += vec3(1.0, 0.94, 0.78) * (pow(s, 90.0) * 6.0 + pow(s, 10.0) * 0.5) * win;
          vec3 T = exp(-t * uExt * 0.85);
          col = surf * T + col * (1.0 - T);
        }
        gl_FragColor = vec4(finalize(col), 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// Sun shafts: vertical soft planes on a world-snapped grid around the camera.
export function makeShafts() {
  const N = isPhone ? 18 : 30;
  const base = new THREE.PlaneGeometry(1, 1, 1, 8);
  base.translate(0, -0.5, 0); // top at 0, hanging down
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const seed = new Float32Array(N * 4);
  const rng = makeRng(9);
  for (let i = 0; i < N; i++) {
    seed[i * 4] = rng(); seed[i * 4 + 1] = rng(); seed[i * 4 + 2] = rng(); seed[i * 4 + 3] = rng();
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = N;
  const side = Math.ceil(Math.sqrt(N));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uGrid: { value: 20 }, uSide: { value: side } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      uniform float uTime; uniform vec3 uCamPos; uniform float uGrid; uniform float uSide;
      attribute vec4 aSeed;
      varying vec2 vUv; varying float vFade; varying vec3 vW; varying float vSeed;
      void main() {
        float id = float(gl_InstanceID);
        vec2 cell = vec2(mod(id, uSide), floor(id / uSide)) - floor(uSide * 0.5);
        vec2 camCell = floor(uCamPos.xz / uGrid);
        vec2 c = (camCell + cell) * uGrid;
        // stable random per world cell
        vec2 wc = camCell + cell;
        float h1 = fract(sin(dot(wc, vec2(12.9898, 78.233))) * 43758.5453);
        float h2 = fract(sin(dot(wc, vec2(39.3468, 11.135))) * 24634.6345);
        float h3 = fract(sin(dot(wc, vec2(73.156, 52.235))) * 13758.937);
        vec3 root = vec3(c.x + h1 * uGrid, 0.0, c.y + h2 * uGrid);
        float width = 2.0 + h3 * 7.0;
        float len = 70.0 + h1 * 60.0;
        // face the camera around the vertical axis
        vec3 toCam = uCamPos - root; toCam.y = 0.0;
        vec3 side = normalize(vec3(-toCam.z, 0.0, toCam.x) + 1e-4);
        vec3 slant = vec3(-0.25, -1.0, -0.15);
        vec3 p = root + side * position.x * width * (1.0 + (-position.y) * 0.6) + slant * (-position.y) * len;
        vUv = vec2(position.x + 0.5, -position.y);
        vW = p;
        vSeed = h3 + h2;
        float d = length(uCamPos.xz - p.xz);
        vFade = smoothstep(3.0, 14.0, d) * (1.0 - smoothstep(60.0, 110.0, d)) * step(0.35, h2 + h1 * 0.5);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uSunK; uniform vec3 uCamPos; uniform sampler2D uNoiseTex;
      varying vec2 vUv; varying float vFade; varying vec3 vW; varying float vSeed;
      void main() {
        float edge = sin(vUv.x * 3.14159);
        edge *= edge;
        float down = vUv.y;
        float fall = exp(-down * 2.4) * smoothstep(0.0, 0.06, down);
        float fl = texture2D(uNoiseTex, vec2(vUv.x * 0.5 + vSeed, uTime * 0.02 + vSeed)).r;
        float a = edge * fall * vFade * (0.35 + fl * 0.9) * uSunK;
        float camDepth = max(-uCamPos.y, 0.0);
        a *= exp(-camDepth * 0.012);
        gl_FragColor = vec4(vec3(0.55, 0.85, 0.82) * a * 0.22, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

// Marine snow: points wrapped in a box around the camera, lit by the lamp.
export function makeSnow() {
  const N = isPhone ? 1100 : 2200;
  const B = 44;
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N);
  const rng = makeRng(4);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rng() * B; pos[i * 3 + 1] = rng() * B; pos[i * 3 + 2] = rng() * B;
    rnd[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: B }, uPx: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBox; uniform float uPx;
      attribute float aR;
      varying float vA; varying vec3 vC;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.13 + aR * 40.0) * 0.6, -uTime * (0.18 + aR * 0.25), cos(uTime * 0.11 + aR * 30.0) * 0.6) + uCurrent * uTime * 0.6;
        vec3 p = mod(position + drift - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        float edge = 1.0 - smoothstep(uBox * 0.32, uBox * 0.5, length(p - uCamPos));
        float inCone;
        vec3 lamp = lampAt(p, normalize(uLampPos.xyz - p), inCone);
        vec3 amb = skyAmbient(p.y, 1.0) * 0.9 + sunAt(p.y) * 0.25;
        vC = amb + lamp * 2.2 + pointLights(p, vec3(0.0, 1.0, 0.0)) * 0.6;
        // below the light, stray plankton blinks in the dark
        float deep = smoothstep(-130.0, -200.0, p.y);
        float bio = deep * pow(max(0.0, sin(uTime * (0.35 + aR * 0.5) + aR * 91.0)), 90.0) * step(0.55, aR);
        vC = water(vC, p) + vec3(0.12, 0.75, 1.0) * bio * 2.2 * exp(-d * 0.02);
        vA = edge * (0.35 + aR * 0.65) + bio;
        gl_PointSize = clamp((1.2 + aR * 1.8 + bio * 1.6) * uPx * 26.0 / max(d, 0.5), 1.0, 11.0 * uPx);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying float vA; varying vec3 vC;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float r = dot(q, q) * 4.0;
        float a = (1.0 - r);
        if (a <= 0.0) discard;
        a = a * a * vA;
        gl_FragColor = vec4(finalize(vC) * a * 0.8, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

// Plankton that lights up where the diver swims, only in the dark below.
export function makeSparks() {
  const N = isPhone ? 700 : 1300;
  const B = 14;
  const pos = new Float32Array(N * 3);
  const rnd = new Float32Array(N);
  const rng = makeRng(9);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = rng() * B; pos[i * 3 + 1] = rng() * B; pos[i * 3 + 2] = rng() * B;
    rnd[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uBox: { value: B }, uPx: { value: 1 }, uTrail: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 999, 0, 0)) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`
      uniform float uBox; uniform float uPx; uniform vec4 uTrail[8];
      attribute float aR;
      varying float vA;
      void main() {
        vec3 drift = vec3(sin(uTime * 0.2 + aR * 40.0) * 0.3, -uTime * 0.05, cos(uTime * 0.17 + aR * 30.0) * 0.3);
        vec3 p = mod(position + drift - uCamPos + uBox * 0.5, uBox) - uBox * 0.5 + uCamPos;
        float w = 0.0;
        for (int i = 0; i < 8; i++) {
          vec3 dv = p - uTrail[i].xyz;
          w += uTrail[i].w * exp(-dot(dv, dv) * 0.4);
        }
        w = min(w, 1.2) * smoothstep(-120.0, -170.0, p.y);
        // each spark flickers as it fades
        w *= 0.6 + 0.4 * sin(uTime * (9.0 + aR * 8.0) + aR * 50.0);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vA = w;
        gl_PointSize = w < 0.02 ? 0.0 : clamp((1.3 + aR * 1.4) * uPx * 40.0 / max(-mv.z, 0.5), 1.5, 12.0 * uPx);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: GLSL_FRAG + /* glsl */`
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float a = 1.0 - dot(q, q) * 4.0;
        if (a <= 0.0) discard;
        gl_FragColor = vec4(vec3(0.2, 0.9, 1.0) * a * a * vA * 2.6, 1.0);
      }`,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 7;
  return m;
}

// Per-frame water grading from the camera's depth.
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
export const envState = { fogFar: 140, depth: 0 };
export function updateEnv(cam, extraExposure = 0) {
  const depth = Math.max(0, -cam.position.y);
  envState.depth = depth;
  U.uCamPos.value.copy(cam.position);
  waterColorAt(depth, tmpA);
  waterColorAt(Math.max(0, depth - 60), tmpB).multiplyScalar(1.25);
  waterColorAt(depth + 150, tmpC).multiplyScalar(0.45);
  U.uFogHoriz.value.copy(tmpA);
  U.uFogUp.value.copy(tmpB);
  U.uFogDown.value.copy(tmpC);
  // clearer water on the shelf, murkier and darker below
  const k = smoothstep(20, 220, depth);
  U.uExt.value.set(0.046 + k * 0.03, 0.020 + k * 0.022, 0.0155 + k * 0.018);
  U.uSunK.value = 1;
  const ex = 1.0 + smoothstep(60, 220, depth) * 0.9 + smoothstep(220, 340, depth) * 0.35 + extraExposure;
  U.uExposure.value = ex;
  envState.fogFar = depth < 90 ? 150 : depth < 190 ? 120 : 95;
}
