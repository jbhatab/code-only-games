// The sky world. Rayleigh and Mie scattering are integrated once into a small table for the low gold sun;
// the dome reads it and adds the sun disc and a high veil of cirrus. The same sky (plus the sunlit cloud sea
// below the horizon) is captured into a prefiltered cube map that lights every surface. Around the camera:
// motes of dust in the light, drifting petals, birds wheeling round the Warden, and water falling into nothing.
import * as THREE from 'three';
import { U, PARS, ATMO, LAYER_FX } from './look.js';
import { FS_VERT } from './glsl.js';
import { makeRng } from '../core/math.js';

const LUT_FRAG = /* glsl */ `
#define M_PI 3.14159265
uniform vec3 uSun;
varying vec2 vUv;
const float Rg = 6360e3;
const float Rt = 6420e3;
const vec3 bR = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const float bM = 10.0e-6;
const vec3 bO = vec3(0.65e-6, 1.881e-6, 0.085e-6);
vec2 sph(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec3 dens(float alt) {
  return vec3(exp(-alt / 8000.0), exp(-alt / 1600.0), max(0.0, 1.0 - abs(alt - 25000.0) / 15000.0));
}
vec3 odToSun(vec3 p, vec3 s) {
  float t = sph(p, s, Rt).y;
  vec3 od = vec3(0.0);
  float dt = t / 8.0;
  for (int i = 0; i < 8; i++) od += dens(length(p + s * (float(i) + 0.5) * dt) - Rg) * dt;
  return od;
}
void main() {
  float phi = vUv.x * M_PI;
  float v = vUv.y * 2.0 - 1.0;
  float e = sign(v) * v * v * 1.5708;
  float se = asin(clamp(uSun.y, -1.0, 1.0));
  vec3 s = vec3(cos(se), sin(se), 0.0);
  vec3 d = vec3(cos(e) * cos(phi), sin(e), cos(e) * sin(phi));
  // looking down from above the cloud sea, the air below still glows like the horizon
  d.y = max(d.y, 0.012);
  d = normalize(d);
  vec3 ro = vec3(0.0, Rg + 2600.0, 0.0);
  float tmax = sph(ro, d, Rt).y;
  vec2 g = sph(ro, d, Rg);
  if (g.x > 0.0) tmax = min(tmax, g.x);
  float mu = dot(d, s);
  float pR = 3.0 / (16.0 * M_PI) * (1.0 + mu * mu);
  float gg = 0.8;
  float pM = 3.0 / (8.0 * M_PI) * ((1.0 - gg * gg) * (1.0 + mu * mu)) / ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * mu, 1.5));
  vec3 sumR = vec3(0.0), sumM = vec3(0.0), od = vec3(0.0);
  const int N = 24;
  float dt = tmax / float(N);
  for (int i = 0; i < N; i++) {
    vec3 p = ro + d * (float(i) + 0.5) * dt;
    float alt = length(p) - Rg;
    vec3 dn = dens(alt) * dt;
    od += dn;
    vec3 ods = odToSun(p, s);
    vec3 tau = bR * (od.x + ods.x) + bM * 1.11 * (od.y + ods.y) + bO * (od.z + ods.z);
    vec3 T = exp(-tau);
    sumR += T * dn.x;
    sumM += T * dn.y;
  }
  vec3 L = 16.0 * (sumR * bR * pR + sumM * bM * pM);
  gl_FragColor = vec4(L * 0.25, 1.0);
}`;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const DOME_FRAG = /* glsl */ `
${PARS}
${ATMO}
uniform float uFlash;
uniform float uEnvMode;
uniform sampler2D uWeather;
varying vec3 vDir;
// the sunlit tops of the cloud sea seen from above, for the environment light and the phone's horizon
vec3 seaTop(vec3 d) {
  vec3 amb = skyLUT(vec3(0.0, 1.0, 0.0)) * 0.6 + skyLUT(normalize(vec3(uSunDir.x, 0.2, uSunDir.z))) * 0.4;
  // at a low sun the sea is gold toward it and lavender blue away from it, lit by the open sky
  float toward = pow(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))) * 0.5 + 0.5, 3.0);
  vec3 c = vec3(0.92, 0.9, 0.88) * (uSunCol * max(uSunDir.y, 0.05) * (0.45 + toward * 1.6) + amb * vec3(0.95, 1.0, 1.12) * 1.15);
  float t = -1.0 / min(d.y, -0.02);
  vec2 p = d.xz * t * 0.04 + uTime * 0.0004;
  float n = texture(uNoise, p).r * 0.6 + texture(uNoise, p * 3.1).g * 0.4;
  c *= 0.75 + n * 0.45;
  c += uSunCol * pow(max(dot(d, uSunDir), 0.0), 8.0) * 0.25;
  return c;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyLUT(d);
  float cs = dot(d, uSunDir);
  // high veil of cirrus and altocumulus, lit gold near the sun
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.06) * 0.035 + vec2(uTime * 0.0009, uTime * 0.0003);
    float n = texture(uNoise, p * vec2(1.0, 2.6)).r;
    float n2 = texture(uNoise, p * vec2(3.0, 7.0) + 0.3).g;
    float n3 = texture(uNoise, p * 0.4 + 0.1).r;
    // (scattered streaks, not a veil: the deep blue must show between them)
    float cir = smoothstep(0.6, 0.86, n * 0.7 + n2 * 0.4 + n3 * 0.25 - 0.1) * smoothstep(0.0, 0.18, d.y);
    vec3 lit = uSunCol * (0.05 + hgPhase(cs, 0.6) * 1.8) + skyLUT(vec3(0.0, 1.0, 0.0)) * 0.3;
    c = mix(c, lit * (0.8 + n2 * 0.4), cir * 0.65);
  }
  // the sun: a hot disc with limb darkening and a soft corona
  float sunR = 0.99996;
  float disc = smoothstep(sunR - 0.00003, sunR, cs);
  float limb = sqrt(max(0.0, 1.0 - (1.0 - cs) / (1.0 - sunR + 1e-6)));
  c += uSunCol * disc * (0.4 + 0.6 * limb) * (uEnvMode > 0.5 ? 6.0 : 900.0) * (1.0 - uStorm * 0.3);
  c += uSunCol * pow(max(cs, 0.0), 900.0) * 3.0 * (1.0 - uStorm * 0.3);
  // below the horizon: the cloud sea (in the main view the volumetric clouds cover this)
  if (d.y < 0.0) c = mix(c, seaTop(d) * (uEnvMode > 0.5 ? 1.0 : 0.6), smoothstep(0.0, -0.06, d.y) * (uEnvMode > 0.5 ? 1.0 : 0.55));
  // storm: a low rolling deck of cloud, torn thin where the sun leaks through, rain curtains on the horizon
  if (uStorm > 0.01) {
    vec2 sp = d.xz / (max(d.y, 0.0) + 0.09);
    vec2 wq = sp * 0.06 + vec2(uTime * 0.006, uTime * 0.0025);
    vec2 warp = vec2(texture(uNoise, wq * 0.7).g, texture(uNoise, wq * 0.7 + 0.5).b) - 0.5;
    float f = texture(uNoise, wq + warp * 0.35).r * 0.55 + texture(uNoise, wq * 2.3 + warp * 0.5 + 0.2).g * 0.3
      + texture(uNoise, wq * 5.1 + 0.7 + uTime * 0.01).b * 0.15;
    float scud = texture(uNoise, sp * 0.16 + vec2(uTime * 0.03, uTime * 0.012)).r;
    // toward the horizon the deck's detail is squeezed below a pixel: let it settle to its average
    float hd = smoothstep(0.015, 0.16, d.y);
    f = mix(0.55, f, hd);
    scud = mix(0.4, scud, hd);
    float thick = smoothstep(0.32, 0.72, f);
    // (dark slate: the gold the low sun throws under it onto the giant must stand out against it)
    vec3 deck = mix(vec3(0.085, 0.09, 0.11), vec3(0.016, 0.018, 0.026), thick);
    // rolled undersides catch a little more light on their tops
    deck *= 0.8 + 0.4 * smoothstep(0.4, 0.9, texture(uNoise, wq * 2.3 + warp * 0.5 + 0.23).g);
    float leak = (1.0 - thick) * pow(max(cs, 0.0), 3.0);
    deck += uSunCol * leak * 0.5;
    // the deck's rolled underside catches the low sun from below on the side toward it
    deck += uSunCol * 0.035 * pow(max(dot(normalize(d.xz + 1e-5), normalize(uSunDir.xz + 1e-5)), 0.0), 2.0) * (1.0 - smoothstep(0.05, 0.5, d.y)) * (0.4 + thick);
    deck = mix(deck, vec3(0.018, 0.02, 0.028), smoothstep(0.55, 0.8, scud) * 0.6 * smoothstep(0.0, 0.3, d.y));
    float hz = 1.0 - smoothstep(-0.02, 0.22, d.y);
    float curtain = texture(uNoise, vec2(atan(d.z, d.x) * 1.3 + uTime * 0.003, 0.3)).r;
    deck = mix(deck, vec3(0.085, 0.09, 0.105) * (0.65 + curtain * 0.7), hz * 0.75);
    // under the deck's ragged edge, low toward the sun, the evening still burns: a band of gold sky where the
    // sun shines in under the storm
    vec2 hsun = normalize(uSunDir.xz + 1e-5);
    float toward = pow(max(dot(normalize(d.xz + 1e-5), hsun), 0.0), 3.0);
    float gap = toward * (1.0 - smoothstep(0.02, 0.2 + texture(uNoise, vec2(atan(d.z, d.x) * 0.9, 0.7)).r * 0.12, d.y));
    c = mix(c, deck, uStorm * 0.95 * (1.0 - gap * 0.85));
    c += vec3(0.75, 0.78, 1.0) * uFlash * 2.5 * smoothstep(-0.1, 0.5, d.y) * (0.3 + (1.0 - thick) * 0.9) * uStorm;
  }
  gl_FragColor = vec4(c * uSkyTint, 1.0);
}`;

export class Sky {
  constructor(renderer, scene, quality, tex) {
    this.r = renderer;
    this.scene = scene;
    this.q = quality;
    this.tex = tex;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.uFlash = { value: 0 };
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.buildLUT();
    this.buildDome();
    this.buildMotes();
    this.buildPetals();
    this.buildBirds();
    this.buildFalls();
    this.envStorm = -1;
    this.updateEnv(true);
  }

  buildLUT() {
    this.lut = new THREE.WebGLRenderTarget(128, 64, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.lut.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.lut.texture.wrapT = THREE.ClampToEdgeWrapping;
    const mat = new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: LUT_FRAG, uniforms: { uSun: U.uSunDir }, depthTest: false, depthWrite: false });
    const s = new THREE.Scene();
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    q.frustumCulled = false;
    s.add(q);
    this.r.setRenderTarget(this.lut);
    this.r.render(s, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
    this.r.setRenderTarget(null);
    U.uSkyLUT.value = this.lut.texture;
  }

  domeMaterial(env) {
    return new THREE.ShaderMaterial({
      uniforms: { ...U, uFlash: this.uFlash, uEnvMode: { value: env ? 1 : 0 }, uWeather: { value: this.tex.weather } },
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
  }

  buildDome() {
    const g = new THREE.SphereGeometry(900, 48, 24);
    this.dome = new THREE.Mesh(g, this.domeMaterial(false));
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);
    // the environment capture: the same sky, with the cloud sea fully drawn beneath the horizon
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), this.domeMaterial(true));
    this.envDome.frustumCulled = false;
    this.envScene.add(this.envDome);
  }

  // Refresh the image based light when the storm changes the sky.
  updateEnv(force) {
    const s = U.uStorm.value;
    if (!force && Math.abs(s - this.envStorm) < 0.08) return false;
    this.envStorm = s;
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 200, { size: this.q.phone ? 128 : 256 });
    U.uEnv.value = this.envRT.texture;
    U.uEnvMax.value = Math.max(1, (this.envRT.texture.mipmaps && this.envRT.texture.mipmaps.length ? this.envRT.texture.mipmaps.length : Math.log2(this.envRT.width) + 1) - 1);
    if (old) old.dispose();
    return true;
  }

  // Specks of dust and pollen drifting in the light round the camera: they flare when the sun is behind them.
  buildMotes() {
    const n = this.q.phone ? 300 : 900;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const rng = makeRng(15);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seed[i] = rng();
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U },
      vertexShader: /* glsl */ `
        attribute vec4 aS;
        uniform float uTime;
        varying vec2 vUv; varying float vA; varying vec3 vW;
        void main() {
          vUv = uv;
          vec3 box = vec3(26.0, 14.0, 26.0);
          vec3 p = aS.xyz * box + vec3(0.35, 0.06, 0.2) * uTime * (0.4 + aS.w);
          p += vec3(sin(uTime * 0.7 + aS.w * 40.0), sin(uTime * 0.5 + aS.x * 30.0), cos(uTime * 0.6 + aS.y * 20.0)) * 0.35;
          vec3 c = cameraPosition - box * 0.5;
          p = c + mod(p - c, box);
          vW = p;
          float dist = length(p - cameraPosition);
          vA = smoothstep(13.0, 6.0, dist) * smoothstep(0.4, 1.5, dist);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float sz = 0.012 + aS.w * 0.02;
          // keep at least half a pixel wide so they shimmer rather than vanish
          sz = max(sz, -mv.z * 0.0011);
          mv.xy += position.xy * sz;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNearFar;
        varying vec2 vUv; varying float vA; varying vec3 vW;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.2, d) * vA;
          if (a < 0.01) discard;
          vec3 V = normalize(cameraPosition - vW);
          float fwd = hgPhase(dot(-V, uSunDir), 0.8);
          vec3 c = uSunCol * (0.05 + fwd * 3.0) * (1.0 - uStorm * 0.8) + envIrrM();
          gl_FragColor = vec4(c * a * 0.5, a * 0.5);
        }`.replace('envIrrM()', 'vec3(0.02, 0.025, 0.03)'),
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.motes = new THREE.Mesh(g, mat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 18;
    this.motes.layers.set(LAYER_FX);
    this.group.add(this.motes);
  }

  // Petals wrap around the camera so they are always drifting past: no CPU work at all.
  buildPetals() {
    const n = this.q.phone ? 120 : 260;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const rng = makeRng(5);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seed[i] = rng();
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = n;
    this.petalU = { uWind: { value: new THREE.Vector3(2.2, -0.6, 1.2) }, uPetalAmt: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.petalU },
      vertexShader: /* glsl */ `
        attribute vec4 aS;
        uniform float uTime; uniform vec3 uWind; uniform float uPetalAmt;
        varying vec2 vUv; varying vec4 vS; varying float vFade; varying vec3 vW; varying vec3 vN;
        void main() {
          vUv = uv; vS = aS;
          vec3 box = vec3(50.0, 26.0, 50.0);
          vec3 p = aS.xyz * box + uWind * uTime * (0.6 + aS.w * 0.8);
          p += vec3(sin(uTime * 1.3 + aS.w * 30.0), sin(uTime * 0.9 + aS.x * 20.0) * 0.5, cos(uTime * 1.1 + aS.y * 25.0)) * 1.2;
          vec3 c = cameraPosition - box * 0.5;
          p = c + mod(p - c, box);
          float dist = length(p - cameraPosition);
          vFade = smoothstep(24.0, 12.0, dist) * smoothstep(0.5, 1.6, dist) * step(aS.w, uPetalAmt);
          // a petal tumbles: a small cupped card spinning about two axes
          float r1 = uTime * (1.5 + aS.x * 3.0) + aS.y * 6.28;
          float r2 = uTime * (1.1 + aS.z * 2.0) + aS.w * 6.28;
          vec3 ax = vec3(cos(r1), sin(r1) * cos(r2), sin(r1) * sin(r2));
          vec3 ay = normalize(cross(ax, vec3(sin(r2), cos(r2), 0.3)));
          vec3 o = ax * position.x * 0.03 + ay * position.y * 0.022;
          o += cross(ax, ay) * (position.x * position.x + position.y * position.y) * -0.012;
          vN = normalize(cross(ax, ay));
          vW = p + o;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        varying vec2 vUv; varying vec4 vS; varying float vFade; varying vec3 vW; varying vec3 vN;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p * vec2(1.0, 1.25)) + abs(p.x) * 0.2 - p.y * 0.15;
          float a = smoothstep(1.0, 0.85, d) * vFade;
          if (a < 0.05) discard;
          vec3 alb = mix(vec3(0.95, 0.62, 0.70), vec3(0.98, 0.9, 0.88), vS.z);
          vec3 N = normalize(gl_FrontFacing ? vN : -vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = dot(N, uSunDir);
          vec3 sun = uSunCol * (1.0 - uStorm * 0.7);
          vec3 c = alb * (sun * (max(ndl, 0.0) + max(-ndl, 0.0) * 0.6) / M_PI + vec3(0.18, 0.2, 0.26));
          c += alb * sun * pow(max(dot(-V, uSunDir), 0.0), 6.0) * 0.5;
          gl_FragColor = vec4(applyFog(c, vW), a);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.petals = new THREE.Mesh(g, mat);
    this.petals.frustumCulled = false;
    this.petals.renderOrder = 18;
    this.petals.layers.set(LAYER_FX);
    this.group.add(this.petals);
  }

  // Birds wheel around the Warden's shoulders: tiny wings against a giant tell you its size.
  buildBirds() {
    const n = 30;
    const g = new THREE.InstancedBufferGeometry();
    // a body and two jointed wings
    const wing = new Float32Array([
      0, 0, 0.25, -0.12, 0, 0, 0, 0, -0.35, 0, 0, 0.25, 0, 0, -0.35, 0.12, 0, 0,
      -0.1, 0, 0.12, -0.55, 0.05, 0.05, -0.1, 0, -0.12, -0.55, 0.05, 0.05, -1.05, 0.1, -0.12, -0.1, 0, -0.12,
      0.1, 0, 0.12, 0.1, 0, -0.12, 0.55, 0.05, 0.05, 0.55, 0.05, 0.05, 0.1, 0, -0.12, 1.05, 0.1, -0.12,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(wing, 3));
    const rng = makeRng(17);
    const s = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) s[i] = rng();
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4));
    g.instanceCount = n;
    this.birdU = { uFlock: { value: new THREE.Vector3(0, 40, -40) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.birdU },
      vertexShader: /* glsl */ `
        attribute vec4 aS;
        uniform float uTime; uniform vec3 uFlock;
        varying vec3 vW;
        void main() {
          // (a loose gyre round the head: some wheel close above it, most wide and higher)
          float r = 14.0 + aS.x * aS.x * 40.0;
          float sp = (0.22 + aS.y * 0.14) * 26.0 / (r + 12.0);
          float a = uTime * sp * (aS.w > 0.15 ? 1.0 : -1.0) + aS.z * 6.28;
          vec3 c = uFlock + vec3(cos(a) * r, sin(uTime * 0.3 + aS.w * 6.0) * 4.0 + aS.w * 22.0 - 4.0, sin(a) * r);
          vec3 fwd = normalize(vec3(-sin(a), 0.0, cos(a))) * (aS.w > 0.15 ? 1.0 : -1.0);
          vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
          float flap = sin(uTime * (6.0 + aS.x * 3.0) + aS.w * 20.0);
          vec3 p = position;
          float ax = abs(p.x);
          p.y += (ax > 0.5 ? flap * 0.55 : flap * 0.2) * smoothstep(0.1, 1.0, ax);
          vec3 w = c + right * p.x * 0.7 + vec3(0.0, p.y * 0.7, 0.0) + fwd * -p.z * 0.7;
          vW = w;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        varying vec3 vW;
        void main() {
          vec3 c = vec3(0.03, 0.028, 0.03) + uSunCol * 0.01;
          gl_FragColor = vec4(c, 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    this.birds = new THREE.Mesh(g, mat);
    this.birds.frustumCulled = false;
    this.group.add(this.birds);
  }

  // Waterfalls spilling off far islands into the void, breaking into mist as they fall.
  buildFalls() {
    const spots = [
      [-63, -8, -24, 3.2, -70, -30], [69, 4, -52, 4, 75, -60], [-88, 18, -108, 5, -95, -120], [103, -12, 26, 3, 110, 20],
      [-54, -30, 74, 2.6, -60, 70], [54, -26, 116, 3, 60, 110], [-120, 10, 36, 4, -130, 30], [128, 24, -128, 6, 140, -140],
      [10, -23, 128, 2.2], [-9, -13.5, 98, 1.8],
    ];
    const pos = [], uv = [], idx = [];
    let vi = 0;
    for (const [x, y, z, w, ix, iz] of spots) {
      const len = 90 + w * 12;
      // it leaves its island's lip outward, away from the island's middle
      const yaw = ix === undefined ? Math.atan2(x, z) : Math.atan2(x - ix, z - iz);
      const cx = Math.cos(yaw), cz = -Math.sin(yaw);
      const segs = 10;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const yy = y - t * len;
        const out = Math.sin(Math.min(t * 3, 1.4)) * 4 + t * 3;
        const ox = Math.sin(yaw) * out, oz = Math.cos(yaw) * out;
        const ww = w * (0.55 + t * 1.1);
        pos.push(x + ox - cx * ww, yy, z + oz - cz * ww, x + ox + cx * ww, yy, z + oz + cz * ww);
        uv.push(0, t, 1, t);
        if (s < segs) {
          const a = vi + s * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      vi += (segs + 1) * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U },
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vW;
        varying float vZ;
        void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vZ = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNearFar;
        varying vec2 vUv; varying vec3 vW; varying float vZ;
        float linZ(float d) { float n = uNearFar.x, f = uNearFar.y; return n * f / (f - d * (f - n)); }
        void main() {
          // drawn after the air: test against the stone by hand, sink into the cloud sea, melt into the haze
          if (linZ(texture(uDepth, gl_FragCoord.xy / uRes).r) < vZ) discard;
          // the sheet tears into ropes of water that fray and drift apart as they fall into mist
          float y = vUv.y;
          float wob = (texture(uNoise, vec2(y * 9.0 - uTime * 0.3, 0.3)).r - 0.5) * 0.22 + (texture(uNoise, vec2(y * 2.0, 0.7)).g - 0.5) * 0.3 * y;
          float x = vUv.x + wob;
          float edge = smoothstep(0.02, 0.25 + y * 0.2, x) * smoothstep(0.98, 0.75 - y * 0.2, x);
          float ropes = texture(uNoise, vec2(x * 3.1 + 0.13, y * 2.5 - uTime * 0.4)).r * 0.6 + texture(uNoise, vec2(x * 7.0, y * 6.0 - uTime * 0.9)).g * 0.4;
          ropes = smoothstep(0.28, 0.6, ropes);
          float fine = texture(uNoise, vec2(x * 13.0, y * 1.1 - uTime * 0.85)).g;
          float fine2 = texture(uNoise, vec2(x * 29.0 + 0.4, y * 2.3 - uTime * 1.3)).b;
          float streak = smoothstep(0.35, 0.8, fine * 0.65 + fine2 * 0.5);
          float puff = texture(uNoise, vec2(x * 3.5 + 0.7, y * 3.0 - uTime * 0.25)).r;
          float mist = smoothstep(0.12, 0.7, y);
          float body = ropes * (0.35 + streak * 0.75);
          float cloud = smoothstep(0.35, 0.8, puff) * 0.5;
          float a = edge * mix(body, cloud, mist) * (1.0 - smoothstep(0.5, 1.0, y));
          // a white lip where it spills over
          a += edge * smoothstep(0.035, 0.0, y) * 0.5;
          vec3 V = normalize(cameraPosition - vW);
          float fwd = hgPhase(dot(-V, uSunDir), 0.6);
          vec3 c = vec3(0.86, 0.9, 0.94) * (uSunCol * 0.3 * (0.55 + streak * 0.5 + fwd * 3.0) + skyLUT(vec3(0.0, 1.0, 0.0)) * 0.55);
          a *= smoothstep(-56.0, -30.0, vW.y);
          float tr = exp(-fogDepth(cameraPosition, -V, length(vW - cameraPosition)));
          c = c * tr + hazeColor(-V) * (1.0 - tr);
          if (a < 0.004) discard;
          gl_FragColor = vec4(c, a * 0.8);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.falls = new THREE.Mesh(g, mat);
    this.falls.renderOrder = 3;
    this.falls.layers.set(LAYER_FX);
    this.group.add(this.falls);
  }

  // One more fall that moves: a stream spilling off a ledge on something alive. It always falls plumb from
  // wherever its lip is now; place it each frame with placeFall.
  fallMesh(segs = 12) {
    const n = (segs + 1) * 2;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    const uv = [], idx = [];
    for (let s = 0; s <= segs; s++) {
      uv.push(0, s / segs, 1, s / segs);
      if (s < segs) { const a = s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.falls.material);
    m.userData.segs = segs;
    m.renderOrder = 3;
    m.frustumCulled = false;
    m.layers.set(LAYER_FX);
    this.group.add(m);
    return m;
  }

  placeFall(m, top, out, w, len) {
    const segs = m.userData.segs, p = m.geometry.attributes.position.array;
    const ox = out.x, oz = out.z, ol = Math.hypot(ox, oz) || 1;
    const dx = ox / ol, dz = oz / ol, cx = -dz, cz = dx;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      // it leaves the lip outward, then drops plumb, spreading as it frays
      const o = Math.sin(Math.min(t * 6, 1.4)) * 2.2 + t * 2.5;
      const ww = w * (0.5 + t * 1.3);
      const x = top.x + dx * o, y = top.y - t * len, z = top.z + dz * o;
      p.set([x - cx * ww, y, z - cz * ww, x + cx * ww, y, z + cz * ww], s * 6);
    }
    m.geometry.attributes.position.needsUpdate = true;
  }

  update(camera, time) {
    this.dome.position.copy(camera.position);
  }

  // Petals shed by the blossom trees: each falls from somewhere in its crown, tumbling and drifting
  // downwind, to fade out a dozen metres below; the cycle loops, so it costs no CPU at all.
  // sites: [[x, y, z, r]] in the world, one per blossom crown.
  buildTreePetals(sites, per) {
    if (!sites.length) return;
    const n = sites.length * per;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const rng = makeRng(17);
    const site = new Float32Array(n * 4), seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const s = sites[Math.floor(i / per)];
      site.set(s, i * 4);
      for (let k = 0; k < 4; k++) seed[i * 4 + k] = rng();
    }
    g.setAttribute('aE', new THREE.InstancedBufferAttribute(site, 4));
    g.setAttribute('aS', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.petalU },
      vertexShader: /* glsl */ `
        attribute vec4 aE; attribute vec4 aS;
        uniform float uTime; uniform vec3 uWind; uniform float uPetalAmt;
        varying vec2 vUv; varying vec4 vS; varying float vFade; varying vec3 vW; varying vec3 vN; varying float vZ;
        void main() {
          vUv = uv; vS = aS;
          // a fall of 7 to 15 m at about 0.9 m/s, from a point in the crown
          float H = 7.0 + aS.x * 8.0;
          float per = H / (0.7 + aS.y * 0.45);
          float ph = fract(uTime / per + aS.w);
          float ang = aS.z * 6.2832, rad = aE.w * sqrt(fract(aS.x * 7.31));
          vec3 p = aE.xyz + vec3(cos(ang) * rad, (fract(aS.y * 5.7) - 0.6) * aE.w, sin(ang) * rad);
          float tt = ph * per;
          p += vec3(uWind.x * 0.35, 0.0, uWind.z * 0.35) * tt + vec3(0.0, -H * ph, 0.0);
          // (a petal falls in a lazy spiral, side to side)
          p += vec3(sin(tt * 1.7 + aS.w * 30.0), 0.0, cos(tt * 1.3 + aS.z * 20.0)) * (0.35 + aS.y * 0.4) * smoothstep(0.0, 0.2, ph);
          vFade = smoothstep(0.0, 0.08, ph) * smoothstep(1.0, 0.75, ph) * step(aS.w, uPetalAmt);
          float r1 = uTime * (1.5 + aS.x * 3.0) + aS.y * 6.28;
          float r2 = uTime * (1.1 + aS.z * 2.0) + aS.w * 6.28;
          vec3 ax = vec3(cos(r1), sin(r1) * cos(r2), sin(r1) * sin(r2));
          vec3 ay = normalize(cross(ax, vec3(sin(r2), cos(r2), 0.3)));
          // (a touch larger than life, or at ten metres it would be under a pixel)
          vec3 o = ax * position.x * 0.06 + ay * position.y * 0.045;
          o += cross(ax, ay) * (position.x * position.x + position.y * position.y) * -0.02;
          vN = normalize(cross(ax, ay));
          vW = p + o;
          vec4 mv = viewMatrix * vec4(vW, 1.0);
          vZ = -mv.z;
          // (far petals would shimmer as specks: they fade out by 45 m)
          vFade *= smoothstep(45.0, 25.0, vZ);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${PARS}
        ${ATMO}
        uniform sampler2D uDepth; uniform vec2 uRes; uniform vec2 uNearFar;
        varying vec2 vUv; varying vec4 vS; varying float vFade; varying vec3 vW; varying vec3 vN; varying float vZ;
        float linZ(float d) { float n = uNearFar.x, f = uNearFar.y; return n * f / (f - d * (f - n)); }
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p * vec2(1.0, 1.25)) + abs(p.x) * 0.2 - p.y * 0.15;
          float a = smoothstep(1.0, 0.8, d) * vFade;
          if (a < 0.05) discard;
          if (linZ(texture(uDepth, gl_FragCoord.xy / uRes).r) < vZ) discard;
          vec3 alb = mix(vec3(0.6, 0.36, 0.42), vec3(0.62, 0.55, 0.53), vS.z);
          vec3 N = normalize(gl_FrontFacing ? vN : -vN);
          vec3 V = normalize(cameraPosition - vW);
          float ndl = dot(N, uSunDir);
          vec3 sun = uSunCol * (1.0 - uStorm * 0.7);
          vec3 c = alb * (sun * (max(ndl, 0.0) + max(-ndl, 0.0) * 0.55) / M_PI + skyLUT(vec3(0.0, 1.0, 0.0)) * 0.35);
          // (a petal between the eye and the sun glows through)
          c += alb * sun * hgPhase(dot(-V, uSunDir), 0.7) * 0.6;
          gl_FragColor = vec4(applyFog(c, vW), a);
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.treePetals = new THREE.Mesh(g, mat);
    this.treePetals.frustumCulled = false;
    this.treePetals.renderOrder = 17;
    this.treePetals.layers.set(LAYER_FX);
    this.group.add(this.treePetals);
  }
}
