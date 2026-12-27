// Particles and weather: dust, mud, snow spray and sparks from the wheels,
// backfire flames, rain streaks, snow flakes lit by the headlights, light
// beams and lamp glows, lightning. Pooled buffers, no allocation per frame.
import * as THREE from 'three';
import { atmo, patchMaterial } from './atmo.js';
import { clamp, rng } from './util.js';
import { SURF } from './track.js';
import { DETAIL } from './terrain.js';

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

// kinds: 0 dust, 1 mud, 2 snow, 3 gravel chips, 4 smoke (white), 5 spark, 6 flame, 7 water spray
const puffVert = /* glsl */ `
attribute vec4 iPos;   // xyz, size
attribute vec4 iData;  // age 0..1, kind, rot, alpha
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uHeadPos, uHeadDir;
uniform float uHeadOn;
uniform sampler2D uHz;
uniform vec4 uDBox;
uniform vec3 uKeyDir;
varying vec4 vData;
varying vec2 vUv;
varying vec2 vQ;
varying vec3 vToCam;
varying vec3 vSunV;
varying float vNear;
varying float vHead;
varying float vShade;
#include <common>
#include <fog_pars_vertex>
void main() {
  // dust in the shade of a canyon rim is lit by the sky only
  vec2 huv = (iPos.xz - uDBox.xy) / uDBox.zw;
  vShade = smoothstep(-0.05, 0.05, asin(clamp(uKeyDir.y, -1.0, 1.0)) - texture2D(uHz, huv).r);
  vData = iData;
  vUv = position.xy + 0.5;
  vec4 mvPosition = modelViewMatrix * vec4(iPos.xyz, 1.0);
  float c = cos(iData.z), s = sin(iData.z);
  vec2 q = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
  vQ = position.xy * 2.0;
  float size = iPos.w;
  mvPosition.xy += q * size;
  vToCam = uCamPos - iPos.xyz;
  // the sun in the puff's own frame (the quad turns, its lighting must not)
  vec3 sv = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
  vSunV = vec3(c * sv.x + s * sv.y, -s * sv.x + c * sv.y, sv.z);
  // inside your headlight beams?
  vec3 hp = iPos.xyz - uHeadPos;
  float hd = length(hp);
  vHead = uHeadOn * smoothstep(0.72, 0.9, dot(hp / max(hd, 0.01), uHeadDir)) * 18.0 / (4.0 + hd * hd * 0.06) * smoothstep(0.5, 2.0, hd);
  // puffs right in front of the lens fade so they never fill the screen
  vNear = smoothstep(size * 1.0, size * 4.0 + 2.0, -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const puffFrag = /* glsl */ `
uniform sampler2D uNoise;
uniform vec3 uSunDir, uSunColor;
uniform vec3 uAmb;
uniform float uHeadOn;
varying vec4 vData;
varying vec2 vUv;
varying vec2 vQ;
varying vec3 vToCam;
varying vec3 vSunV;
varying float vNear;
varying float vHead;
varying float vShade;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float kind = vData.y;
  float age = vData.x;
  // billows: two octaves that drift apart as the puff grows and thins at the edges
  float n = texture2D(uNoise, vUv * 0.45 + vData.zw * 3.1).g;
  float n2 = texture2D(uNoise, vUv * 1.3 + vData.zz * 1.7 + age * 0.15).r;
  float bil = n * 0.62 + n2 * 0.38;
  float shape = smoothstep(1.0, 0.25, r + (bil - 0.5) * (0.8 + age * 0.6));
  float a = shape * vData.w;
  vec3 col;
  vec3 V = normalize(vToCam);
  // a soft ball: lit on the sun side, darker underneath and away
  vec3 N = vec3(vQ, sqrt(max(1.0 - dot(vQ, vQ), 0.0)) + 0.15);
  N = normalize(N + vec3((bil - 0.5) * 0.9));
  float lam = clamp(dot(N, normalize(vSunV)) * 0.6 + 0.4, 0.0, 1.0);
  // forward scattering: thin dust glows when you look toward the sun through it
  float cosT = dot(-V, uSunDir);
  float g = 0.65;
  float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) * 0.08;
  float thin = 1.0 - shape * 0.6;
  vec3 sun = uSunColor * (lam * 0.55 + hg * thin * 1.4) * vShade;
  vec3 head = vec3(1.0, 0.94, 0.82) * vHead;
  if (kind < 0.5) {        // dust
    col = vec3(0.8, 0.63, 0.45) * (uAmb * (0.85 + 0.3 * N.y) + sun * 1.1 + head);
  } else if (kind < 1.5) { // mud
    col = vec3(0.16, 0.11, 0.07) * (uAmb + uSunColor * 0.3 + head * 0.5);
    a = smoothstep(0.75, 0.35, r + (n - 0.5) * 0.9) * vData.w;
  } else if (kind < 2.5) { // snow: soft powder, bright where the lamps catch it
    col = vec3(0.9, 0.94, 1.0) * (uAmb * (1.3 + 0.4 * N.y) + sun * 0.6 + head * 1.3);
    a = smoothstep(1.0, 0.0, r + (bil - 0.5) * 0.7) * vData.w * 0.75;
  } else if (kind < 3.5) { // gravel chips
    col = vec3(0.35, 0.32, 0.3) * (uAmb + uSunColor * 0.4 + head * 0.4);
    a = step(r, 0.5) * vData.w;
  } else if (kind < 4.5) { // smoke
    col = vec3(0.75, 0.75, 0.78) * (uAmb * 1.2 + sun + head);
  } else {                 // water spray: fine mist, it shines in the lamps
    col = vec3(0.7, 0.75, 0.8) * (uAmb * 1.4 + sun * 0.5 + head * vec3(0.9, 0.97, 1.08) * 1.3);
    a = smoothstep(1.0, 0.1, r + (bil - 0.5) * 0.9) * vData.w;
  }
  gl_FragColor = vec4(col, a * vNear);
  #include <fog_fragment>
}`;
const glowFrag = /* glsl */ `
varying vec4 vData;
varying vec2 vUv;
varying vec3 vToCam;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float kind = vData.y;
  float a = smoothstep(1.0, 0.0, r);
  vec3 col = kind < 5.5 ? vec3(4.0, 1.8, 0.6) : mix(vec3(6.0, 3.2, 1.0), vec3(3.0, 0.6, 0.15), vData.x);
  gl_FragColor = vec4(col * a * a * vData.w, 1.0);
  #include <fog_fragment>
}`;

class Pool {
  constructor(n, glow, noiseTex) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n).fill(-1);
    this.size0 = new Float32Array(n);
    this.size1 = new Float32Array(n);
    this.kind = new Float32Array(n);
    this.rot = new Float32Array(n);
    this.spin = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.next = 0;
    const g = quad();
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.iData = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.iPos.setUsage(THREE.DynamicDrawUsage);
    this.iData.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.iPos);
    g.setAttribute('iData', this.iData);
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      vertexShader: puffVert,
      fragmentShader: glow ? glowFrag : puffFrag,
      uniforms: {
        uNoise: { value: noiseTex },
        uSunDir: atmo.u.uSunDir,
        uSunColor: atmo.u.uSunColor,
        uCamPos: atmo.u.uCamPos,
        uHeadOn: atmo.u.uHeadOn,
        uHeadPos: atmo.u.uHeadPos,
        uHeadDir: atmo.u.uHeadDir,
        uAmb: { value: new THREE.Color(0.4, 0.4, 0.45) },
        uHz: DETAIL.hz,
        uDBox: DETAIL.box,
        uKeyDir: atmo.u.uKeyDir,
      },
      transparent: true,
      depthWrite: false,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: true,
    });
    patchMaterial(mat);
    this.mat = mat;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 3 : 2;
    this.geo = g;
  }
  spawn(x, y, z, vx, vy, vz, life, s0, s1, kind, alpha, drag, grav) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life;
    this.size0[i] = s0; this.size1[i] = s1;
    this.kind[i] = kind; this.alpha[i] = alpha;
    this.rot[i] = Math.random() * 6.28; this.spin[i] = (Math.random() - 0.5) * 1.5;
    this.drag[i] = drag; this.grav[i] = grav;
  }
  step(dt, windX, windZ) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      if (this.life[i] < 0) continue;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.life[i] = -1; continue; }
      const k = Math.exp(-this.drag[i] * dt);
      const o = i * 3;
      this.vel[o] = (this.vel[o] - windX) * k + windX;
      this.vel[o + 1] = this.vel[o + 1] * k - this.grav[i] * dt;
      this.vel[o + 2] = (this.vel[o + 2] - windZ) * k + windZ;
      this.pos[o] += this.vel[o] * dt; this.pos[o + 1] += this.vel[o + 1] * dt; this.pos[o + 2] += this.vel[o + 2] * dt;
      this.rot[i] += this.spin[i] * dt;
    }
  }
  upload() {
    let c = 0;
    const P = this.iPos.array, D = this.iData.array;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] < 0) continue;
      const t = this.age[i] / this.life[i];
      P[c * 4] = this.pos[i * 3]; P[c * 4 + 1] = this.pos[i * 3 + 1]; P[c * 4 + 2] = this.pos[i * 3 + 2];
      P[c * 4 + 3] = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.sqrt(t);
      // fade in quickly, out slowly
      const fade = Math.min(1, t * 8) * (1 - t) * (1 - t);
      D[c * 4] = t; D[c * 4 + 1] = this.kind[i]; D[c * 4 + 2] = this.rot[i]; D[c * 4 + 3] = this.alpha[i] * fade;
      c++;
    }
    this.geo.instanceCount = c;
    this.iPos.clearUpdateRanges(); this.iPos.addUpdateRange(0, c * 4); this.iPos.needsUpdate = true;
    this.iData.clearUpdateRanges(); this.iData.addUpdateRange(0, c * 4); this.iData.needsUpdate = true;
  }
}

// Weather particles live in a box that follows the camera; the GPU moves them.
// far: a second, deeper box that only a long lens in a framed shot sees (a storm compressed by the lens)
function makeWeather(n, snow, noiseTex, far = false) {
  const g = quad();
  const r = rng((snow ? 3 : 4) + (far ? 10 : 0));
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) seed[i] = r();
  g.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: atmo.u.uTime, uCamPos: atmo.u.uCamPos, uAmt: { value: 0 },
      uHeadPos: atmo.u.uHeadPos, uHeadDir: atmo.u.uHeadDir, uHeadOn: atmo.u.uHeadOn,
      uVel: { value: new THREE.Vector3() }, uWind: atmo.u.uWind, uFlash: atmo.u.uFlash,
      uAmb: { value: new THREE.Color(0.3, 0.32, 0.36) },
      uPhoto: { value: 0 }, uFocus: { value: 8 }, uDofK: { value: 0.004 }, uBoxC: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 iSeed;
      uniform float uTime, uAmt, uHeadOn, uWind, uFlash, uPhoto, uFocus, uDofK;
      uniform vec3 uCamPos, uHeadPos, uHeadDir, uVel, uBoxC;
      varying float vA;
      varying vec2 vQ;
      varying float vLit;
      varying vec3 vShape;
      void main() {
        float B = ${far ? '110.0' : snow ? '36.0' : '30.0'};
        float H = ${far ? '40.0' : snow ? '20.0' : '18.0'};
        float fall = ${snow ? '1.6 + iSeed.w * 1.6' : '19.0 + iSeed.w * 6.0'};
        vec3 wind = vec3(${snow ? '3.0' : '1.5'}, 0.0, ${snow ? '-1.5' : '0.5'}) * (0.5 + uWind);
        vec3 p = vec3(iSeed.x * B, iSeed.y * H, iSeed.z * B);
        p += wind * uTime;
        p.y -= fall * uTime;
        ${snow ? 'p.x += sin(uTime * 1.3 + iSeed.y * 30.0) * 0.6; p.z += cos(uTime * 1.1 + iSeed.x * 20.0) * 0.6;' : ''}
        // wrap into a box centred a little ahead of the camera (in a photo, between it and the car), so no
        // flake is wasted behind the lens and a long lens still looks through falling snow
        vec3 base = uBoxC - vec3(B * 0.5, H * 0.45, B * 0.5);
        p = base + mod(p - base, vec3(B, H, B));
        float edge = 1.0 - smoothstep(B * 0.36, B * 0.5, length(p.xz - uBoxC.xz));
        // only part of the pool shows in light weather
        float on = step(iSeed.w, uAmt);
        vec3 vel = vec3(wind.x, -fall, wind.z) - uVel;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vec3 vv = (modelViewMatrix * vec4(vel, 0.0)).xyz;
        float dist = length(mv.xyz);
        // flakes: mostly small, a few big clumps; drops are thin
        float r0 = ${snow ? '0.006 + 0.034 * pow(fract(iSeed.z * 7.13), 2.2)' : '0.003 + 0.002 * fract(iSeed.z * 5.7)'};
        // a few flakes drift right in front of the lens in a photo: big, soft and faint
        float big = ${snow && !far ? 'step(0.972, fract(iSeed.y * 17.3)) * uPhoto' : '0.0'};
        // out of focus: the lens spreads each one into a soft disc, wider the further it is from the focus
        float coc = min(uDofK * abs(1.0 - uFocus / max(dist, 0.1)), mix(0.035, 0.11, big)) * dist / projectionMatrix[1][1];
        float r = r0 + coc;
        // the path covered while the shutter is open: round when slow, a streak only at speed
        float shutter = mix(1.0 / 60.0, ${snow ? '1.0 / 500.0' : '1.0 / 125.0'}, uPhoto); // a night photo of rain needs a slower shutter
        float L = length(vv.xy) * shutter * 0.5;
        vec2 dir = normalize(vv.xy + vec2(0.0001));
        // (side, dir) must keep the quad's winding, or the flake is culled as a back face
        vec2 side = vec2(dir.y, -dir.x);
        vQ = vec2(position.x * 2.0 * r, position.y * 2.0 * (r + L));
        mv.xy += side * vQ.x + dir * vQ.y;
        // defocus: a flat disc with a soft rim; in focus: a soft round core
        vShape = vec3(r, L, coc / r);
        // the same light spread over a disc and a streak: fainter (a little brighter than true so near bokeh
        // still reads, but a lens full of big discs reads as a filter, not a storm)
        vA = on * pow(r0 / r, 1.45) * mix(1.0, r / (r + L), 0.6);
        vA *= mix(smoothstep(${snow ? '0.3, 0.9' : '0.6, 1.6'} + uPhoto * 1.5, dist), smoothstep(0.35, 0.9, dist) * 0.55, big) * edge;
        // no two flakes alike: some catch more light, some are thin or turned edge on
        vA *= ${snow ? '0.45 + 0.95 * fract(iSeed.x * 13.7 + iSeed.z * 3.1)' : '0.6 + 0.6 * fract(iSeed.x * 13.7)'};
        ${far ? 'vA *= smoothstep(22.0, 32.0, dist); // the near box holds the first metres' : ''}
        // tiny far ones would alias, so they fade (by their size on screen: a long lens keeps them)
        vA *= smoothstep(0.0, 0.0021, r / dist * projectionMatrix[1][1]);
        // headlights catch the flakes
        vec3 toP = p - uHeadPos;
        float dl = length(toP);
        float cd = dot(toP / max(dl, 0.001), uHeadDir);
        float cone = smoothstep(0.78, 0.95, cd);
        // flakes in the beam glow, most where it is still tight and strong
        vLit = uHeadOn * cone * (1.0 - smoothstep(6.0, 60.0, dl)) * (5.0 + 4.0 * smoothstep(0.9, 0.98, cd)) + uFlash * 2.0;
        // a lit flake's light spread over a wide disc is dimmer per pixel
        vLit *= r0 / r;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uAmb;
      varying float vA;
      varying vec2 vQ;
      varying float vLit;
      varying vec3 vShape;
      void main() {
        float r = vShape.x, L = vShape.y;
        float d = length(vec2(vQ.x, max(abs(vQ.y) - L, 0.0))) / r;
        if (d > 1.0) discard;
        float core = exp(-d * d * 4.5);
        float disc = smoothstep(1.0, 0.45, d) * (0.85 + 0.15 * smoothstep(0.3, 0.8, d));
        float a = mix(core, disc, smoothstep(0.2, 0.7, vShape.z));
        vec3 c = ${snow ? 'vec3(0.9, 0.93, 1.0)' : 'vec3(0.65, 0.7, 0.8)'} * (uAmb * ${snow ? '2.4' : '3.2'} + vLit);
        gl_FragColor = vec4(c, a * vA * ${snow ? '1.0' : '0.85'});
      }`,
    transparent: true,
    depthWrite: false,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

// Additive cone for a headlight beam in the air.
function makeBeam() {
  const g = new THREE.ConeGeometry(4.2, 26, 20, 6, true);
  g.translate(0, -13, 0);
  g.rotateX(-Math.PI / 2); // tip at origin, opening along -z... we want +z
  g.rotateY(Math.PI);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 }, uNoise: { value: null }, uTime: atmo.u.uTime },
    vertexShader: /* glsl */ `
      varying float vL; varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vL = clamp(position.z / 26.0, 0.0, 1.0);
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mv.xyz);
        vP = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uI, uTime;
      uniform sampler2D uNoise;
      varying float vL; varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float edge = pow(abs(dot(vN, vV)), 1.6);
        float n = texture2D(uNoise, vec2(vP.x * 0.05 + uTime * 0.02, vP.z * 0.03 - uTime * 0.05)).r;
        float a = edge * (1.0 - vL) * (1.0 - vL) * smoothstep(0.0, 0.06, vL) * uI * (0.6 + 0.8 * n);
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * a * 0.22, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

export class FX {
  constructor(scene, noiseTex, q) {
    this.q = q;
    this.smoke = new Pool(q.phone ? 600 : 1600, false, noiseTex);
    this.glow = new Pool(q.phone ? 120 : 220, true, noiseTex);
    scene.add(this.smoke.mesh);
    scene.add(this.glow.mesh);
    this.rain = makeWeather(q.phone ? 1400 : 4000, false, noiseTex);
    this.snow = makeWeather(q.phone ? 2400 : 6000, true, noiseTex);
    scene.add(this.rain);
    scene.add(this.snow);
    this.rainFar = makeWeather(q.phone ? 0 : 4000, false, noiseTex, true);
    this.snowFar = makeWeather(q.phone ? 0 : 6000, true, noiseTex, true);
    this.rainFar.visible = this.snowFar.visible = false;
    scene.add(this.rainFar);
    scene.add(this.snowFar);
    this.beam = makeBeam();
    this.beam.material.uniforms.uNoise.value = noiseTex;
    scene.add(this.beam);
    // lamp glow sprites for every car at night (instanced quads, additive)
    const g = quad();
    this.flareN = 6 * 4 + 8;
    this.staticLamps = [];
    this.staticOn = 0;
    this.flarePos = new THREE.InstancedBufferAttribute(new Float32Array(this.flareN * 4), 4);
    this.flareCol = new THREE.InstancedBufferAttribute(new Float32Array(this.flareN * 4), 4);
    this.flarePos.setUsage(THREE.DynamicDrawUsage); this.flareCol.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.flarePos);
    g.setAttribute('iCol', this.flareCol);
    g.instanceCount = 0;
    this.flareGeo = g;
    const fm = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute vec4 iPos; attribute vec4 iCol;
        varying vec2 vUv; varying vec4 vC;
        void main() {
          vUv = position.xy + 0.5; vC = iCol;
          vec4 mv = modelViewMatrix * vec4(iPos.xyz, 1.0);
          mv.xyz += normalize(-mv.xyz) * 0.6;
          mv.xy += position.xy * iPos.w * vec2(2.2, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying vec4 vC;
        void main() {
          vec2 p = (vUv - 0.5) * vec2(2.2, 1.0);
          float r = length(p) * 2.0;
          // a hot core on the lamp, a faint halo, a thin horizontal streak: a lens, not fog
          float a = exp(-r * r * 16.0) * 1.3 + exp(-r * r * 3.0) * 0.12 + exp(-abs(p.y) * 60.0) * smoothstep(1.1, 0.0, abs(p.x)) * 0.18;
          gl_FragColor = vec4(vC.rgb * a * vC.a, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.flares = new THREE.Mesh(g, fm);
    this.flares.frustumCulled = false;
    this.flares.renderOrder = 6;
    scene.add(this.flares);
    // lightning bolt
    this.boltGeo = new THREE.BufferGeometry();
    this.boltPos = new Float32Array(64 * 2 * 3);
    this.boltGeo.setAttribute('position', new THREE.BufferAttribute(this.boltPos, 3));
    const bm = new THREE.MeshBasicMaterial({ color: 0xc8d8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    bm.color.multiplyScalar(6);
    this.bolt = new THREE.Mesh(this.boltGeo, bm);
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;
    scene.add(this.bolt);
    this.flashT = 0; this.nextStrike = 4; this.strikes = []; this.boltT = 0;
    this.rngF = rng(31);
    this.thunder = []; // queued thunder for audio: {delay, power}
  }

  // Emit from a car's wheels and body this tick.
  emitCar(car, isPlayer, dt, quality) {
    const sp = car.speed;
    // a car leaving a crest on loose ground throws a sheet of dust and grit off its rear tyres
    if (car.grounded === 0 && car._wasDown && sp > 12 && car.surf !== SURF.TARMAC && car.surf !== SURF.MUD) {
      const n = Math.round((isPlayer ? 16 : 8) * quality);
      const k = car.surf === SURF.SNOW ? 2 : 0;
      for (let i = 0; i < n; i++) {
        const w = 2 + (i & 1);
        const x = car.wPos[w * 3], y = car.wPos[w * 3 + 1], z = car.wPos[w * 3 + 2];
        const back = 0.25 + Math.random() * 0.35, side = (Math.random() - 0.5) * 3;
        this.smoke.spawn(x, y + 0.1, z, car.vx * back + car.rx * side, 1.2 + Math.random() * 2.2, car.vz * back + car.rz * side, 1.6 + Math.random() * 1.6, 0.5, 3 + Math.random() * 2.5, k, 0.26, 1.5, -0.1);
        if (k === 0 && Math.random() < 0.4) this.smoke.spawn(x, y + 0.1, z, car.vx * (0.5 + Math.random() * 0.3) + car.rx * side, 2 + Math.random() * 3, car.vz * (0.5 + Math.random() * 0.3) + car.rz * side, 0.8, 0.06, 0.06, 3, 1, 0.5, 9.8);
      }
    }
    car._wasDown = car.grounded >= 2;
    for (let w = 0; w < 4; w++) {
      if (!car.wContact[w]) continue;
      const slip = car.wSlip[w];
      const surf = car.wSurf[w];
      const rear = w >= 2;
      const loose = surf !== SURF.TARMAC;
      // rate: rolling on loose surfaces throws a little, sliding throws a lot; sand and powder a plume
      const plume = surf === SURF.SAND || surf === SURF.SNOW || (surf === SURF.GRAVEL && atmo.wet < 0.4);
      let rate = (loose ? sp * (plume ? 0.42 : 0.05) : 0) + slip * (loose ? 1.0 : 0.9);
      if (!rear) rate *= 0.35;
      if (!isPlayer) rate *= plume ? 0.75 : 0.45;
      rate *= quality;
      let n = rate * dt;
      const x = car.wPos[w * 3], y = car.wPos[w * 3 + 1], z = car.wPos[w * 3 + 2];
      while (n > 0) {
        if (n < 1 && Math.random() > n) break;
        n -= 1;
        const back = 0.3 + Math.random() * 0.5;
        const vx = car.vx * back + (Math.random() - 0.5) * 3 - car.fx * slip * 0.2;
        const vz = car.vz * back + (Math.random() - 0.5) * 3 - car.fz * slip * 0.2;
        if (surf === SURF.SAND || (surf === SURF.GRAVEL && atmo.wet < 0.4)) {
          this.smoke.spawn(x, y + 0.2, z, vx * 0.5, 0.6 + Math.random() * 1.5, vz * 0.5, 2 + Math.random() * 2, 0.6, 3.5 + Math.random() * 2.5, 0, 0.2, 1.4, -0.12);
          if (Math.random() < 0.12) this.smoke.spawn(x, y + 0.1, z, vx * 0.6, 2 + Math.random() * 2, vz * 0.6, 0.7, 0.06, 0.06, 3, 1, 0.5, 9.8);
        } else if (surf === SURF.MUD) {
          this.smoke.spawn(x, y + 0.15, z, vx * 0.7, 1.5 + Math.random() * 2.5, vz * 0.7, 0.9, 0.1, 0.18, 1, 1, 0.4, 9.8);
          if (atmo.wet > 0.5 && Math.random() < 0.3) this.smoke.spawn(x, y + 0.2, z, vx * 0.5, 1 + Math.random() * 1.5, vz * 0.5, 0.8, 0.4, 1.8, 5, 0.35, 1.5, 2);
        } else if (surf === SURF.SNOW) {
          // powder: a burst low behind the tyre that rises and hangs
          this.smoke.spawn(x, y + 0.2, z, vx * 0.5, 1 + Math.random() * 2, vz * 0.5, 1.2 + Math.random(), 0.3, 2.2 + Math.random() * 1.2, 2, 0.3, 1.3, 0.6);
        } else if (surf === SURF.GRAVEL) {
          this.smoke.spawn(x, y + 0.1, z, vx * 0.6, 2 + Math.random() * 2, vz * 0.6, 0.7, 0.06, 0.06, 3, 1, 0.5, 9.8);
        } else {
          // tarmac: only tyre smoke when sliding hard, spray when wet
          if (slip > 4) this.smoke.spawn(x, y + 0.2, z, vx * 0.3, 0.5, vz * 0.3, 1.8, 0.5, 3.5, 4, 0.22 * Math.min(1, slip / 10), 1.6, -0.1);
          if (atmo.wet > 0.3 && sp > 10) this.smoke.spawn(x, y + 0.2, z, vx * 0.6, 1, vz * 0.6, 0.6, 0.3, 1.5, 5, 0.3, 1.5, 3);
        }
      }
    }
    // spray: a wet road throws a mist off every tyre, thicker with speed
    if (atmo.wet > 0.35 && sp > 8 && car.surf !== SURF.SNOW) {
      let n = sp * 0.22 * (atmo.wet - 0.2) * (isPlayer ? 1 : 0.45) * quality * dt;
      while (n > 0) {
        if (n < 1 && Math.random() > n) break;
        n -= 1;
        const w = 2 + (Math.random() < 0.5 ? 1 : 0);
        if (!car.wContact[w]) continue;
        const x = car.wPos[w * 3], y = car.wPos[w * 3 + 1], z = car.wPos[w * 3 + 2];
        const k = 0.35 + Math.random() * 0.4;
        this.smoke.spawn(x - car.fx * 0.4, y + 0.15, z - car.fz * 0.4, car.vx * k + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.4, car.vz * k + (Math.random() - 0.5) * 2, 0.6 + Math.random() * 0.4, 0.3, 1.8, 5, 0.14, 1.8, 1.5);
      }
    }
    // powder hangs in the air behind fast cars on snow
    if (car.surf === SURF.SNOW && sp > 15 && Math.random() < dt * (isPlayer ? 5 : 2) * quality) {
      this.smoke.spawn(car.px - car.fx * 2.2, car.py + 0.2, car.pz - car.fz * 2.2, car.vx * 0.25, 0.6, car.vz * 0.25, 3, 2, 6, 2, 0.12, 0.9, 0.05);
    }
    // a long trail of hanging dust behind fast cars on sand
    if (car.surf === SURF.SAND && sp > 15 && Math.random() < dt * (isPlayer ? 7 : 3) * quality) {
      this.smoke.spawn(car.px - car.fx * 2, car.py, car.pz - car.fz * 2, car.vx * 0.2, 0.4, car.vz * 0.2, 5, 2.5, 9, 0, 0.16, 0.8, -0.05);
    }
  }

  backfire(car) {
    const x = car.px - car.fx * 2.05 + car.rx * 0.5, y = car.py - 0.24 + car.uy * 0, z = car.pz - car.fz * 2.05 + car.rz * 0.5;
    // a short tongue of flame out of the pipe, not a ball rolling down the road
    for (let i = 0; i < 4; i++) {
      this.glow.spawn(x - car.fx * 0.08 * i, y, z - car.fz * 0.08 * i, car.vx - car.fx * (3 + 2 * i), (Math.random() - 0.3) * 0.5, car.vz - car.fz * (3 + 2 * i), 0.05 + Math.random() * 0.04, 0.14 - i * 0.02, 0.26 - i * 0.03, 6, 1, 3, 0);
    }
  }

  sparks(x, y, z, vx, vz, n) {
    for (let i = 0; i < n; i++) {
      this.glow.spawn(x, y, z, vx * 0.6 + (Math.random() - 0.5) * 8, 1 + Math.random() * 4, vz * 0.6 + (Math.random() - 0.5) * 8, 0.3 + Math.random() * 0.4, 0.09, 0.04, 5, 1, 0.8, 9.8);
    }
  }

  landingPuff(car, kind) {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * 6.28;
      const k = kind === SURF.SNOW ? 2 : kind === SURF.MUD ? 5 : kind === SURF.TARMAC ? 4 : 0;
      const big = k === 2 ? 0.6 : 1;
      this.smoke.spawn(car.px + Math.cos(a) * 1.5, car.py - 0.4, car.pz + Math.sin(a) * 1.8, Math.cos(a) * 4 + car.vx * 0.3, 0.6, Math.sin(a) * 4 + car.vz * 0.3, 2.0, big, 4 * big, k, 0.3, 1.8, -0.05);
    }
  }

  // Ambient dust motes in the low sun.
  ambient(cam, dt, quality) {
    if (atmo.dust > 0.05 && Math.random() < dt * 10 * atmo.dust * quality) {
      const a = Math.random() * 6.28, r = 6 + Math.random() * 30;
      this.smoke.spawn(cam.x + Math.cos(a) * r, cam.y - 1 + Math.random() * 4, cam.z + Math.sin(a) * r, 1.2, 0.05, 0.3, 7, 1.5, 4, 0, 0.07 * atmo.dust, 0.2, 0);
    }
  }

  // Rain and snow follow the light keys; called after the atmosphere updates.
  syncWeather() {
    this.rain.material.uniforms.uAmt.value = atmo.rain;
    this.snow.material.uniforms.uAmt.value = atmo.snow;
    this.rain.visible = atmo.rain > 0.01;
    this.snow.visible = atmo.snow > 0.01;
    this.rainFar.material.uniforms.uAmt.value = atmo.rain;
    this.snowFar.material.uniforms.uAmt.value = atmo.snow;
    // only a framed shot through a long lens looks deep enough into the storm to need them
    const deep = !this.q.phone && this.rain.material.uniforms.uPhoto.value > 0.5;
    this.rainFar.visible = deep && atmo.rain > 0.01;
    this.snowFar.visible = deep && atmo.snow > 0.01;
  }

  // Weather and lightning, once per tick.
  step(dt, cam, camVel) {
    // the same wind the grass bends to, in gusts: dust drifts off downwind and lifts away
    this.windT = (this.windT || 0) + dt;
    const wind = atmo.u.uWind.value * (0.75 + 0.4 * Math.sin(this.windT * 1.6) * Math.sin(this.windT * 0.53 + 1.0));
    this.smoke.step(dt, 1.6 * wind, 1.1 * wind);
    this.glow.step(dt, 0, 0);
    this.syncWeather();
    if (camVel) for (const w of [this.rain, this.snow, this.rainFar, this.snowFar]) w.material.uniforms.uVel.value.copy(camVel);
    // lightning in the storm
    this.flashT -= dt;
    if (atmo.storm > 0.3) {
      this.nextStrike -= dt * atmo.storm;
      if (this.nextStrike <= 0) {
        this.nextStrike = 3 + this.rngF() * 7;
        this.strike(cam);
      }
    }
    let f = 0;
    for (const s of this.strikes) {
      s.t += dt;
      // a flicker: two or three pulses
      const p = Math.exp(-s.t * 9) * (0.6 + 0.4 * Math.sin(s.t * 70)) + Math.exp(-Math.max(0, s.t - 0.12) * 12) * (s.t > 0.12 ? 0.7 : 0);
      f = Math.max(f, p * s.power);
    }
    this.strikes = this.strikes.filter((s) => s.t < 1.2);
    atmo.flash = f;
    this.boltT -= dt;
    this.bolt.visible = this.boltT > 0;
    if (this.bolt.visible) this.bolt.material.opacity = clamp(this.boltT / 0.25, 0, 1);
    for (const t of this.thunder) t.delay -= dt;
  }

  strike(cam) {
    const r = this.rngF;
    const power = 0.6 + r() * 0.6;
    this.strikes.push({ t: 0, power });
    const dist = 500 + r() * 1500;
    this.thunder.push({ delay: dist / 340, power: power * (1 - dist / 2500) + 0.2 });
    // build a jagged bolt somewhere ahead of the camera
    const a = r() * 6.28;
    let x = cam.x + Math.cos(a) * dist, z = cam.z + Math.sin(a) * dist, y = cam.y + 600;
    const groundY = cam.y - 50;
    const segs = 30;
    const P = this.boltPos;
    let k = 0;
    for (let i = 0; i < segs; i++) {
      const nx = x + (r() - 0.5) * 50, nz = z + (r() - 0.5) * 50, ny = y - (y - groundY) / (segs - i);
      const w = 3.5 * (1 - i / segs) + 1;
      // two triangles facing the camera roughly: widen along x and z
      P[k++] = x - w; P[k++] = y; P[k++] = z;
      P[k++] = x + w; P[k++] = y; P[k++] = z;
      P[k++] = nx + w; P[k++] = ny; P[k++] = nz;
      P[k++] = x - w; P[k++] = y; P[k++] = z;
      P[k++] = nx + w; P[k++] = ny; P[k++] = nz;
      P[k++] = nx - w; P[k++] = ny; P[k++] = nz;
      x = nx; y = ny; z = nz;
      if (k + 18 > P.length) break;
    }
    this.boltGeo.setDrawRange(0, k / 3);
    this.boltGeo.attributes.position.needsUpdate = true;
    this.boltT = 0.3;
  }

  // Lamp glows for all cars; called per frame with the car list. A lamp only
  // flares when it points at the camera, and never fills the lens up close.
  updateFlares(cars, headOn, brakeOf, cam) {
    const P = this.flarePos.array, C = this.flareCol.array;
    let n = 0;
    for (const c of cars) {
      if (!c.visible) continue;
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1;
        // headlights
        // on the headlamps themselves
        const hx = c.px + c.fx * 2.09 + c.rx * sx * 0.43 + c.ux * 0.12;
        const hy = c.py + c.fy * 2.09 + c.ry * sx * 0.43 + c.uy * 0.12;
        const hz = c.pz + c.fz * 2.09 + c.rz * sx * 0.43 + c.uz * 0.12;
        let dx = cam.x - hx, dy = cam.y - hy, dz = cam.z - hz;
        let dl = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-3;
        let face = (c.fx * dx + c.fy * dy + c.fz * dz) / dl;
        face = Math.min(1, Math.max(0, (face + 0.15) / 0.9));
        const near = Math.min(1, Math.max(0.25, (dl - 2) / 10));
        P[n * 4] = hx; P[n * 4 + 1] = hy; P[n * 4 + 2] = hz; P[n * 4 + 3] = (0.45 + face * 0.55) * near;
        C[n * 4] = 1.0; C[n * 4 + 1] = 0.92; C[n * 4 + 2] = 0.78; C[n * 4 + 3] = headOn * 1.3 * face * face;
        n++;
        const tx = c.px - c.fx * 2.0 + c.rx * sx * 0.62 + c.ux * 0.22;
        const ty = c.py - c.fy * 2.0 + c.ry * sx * 0.62 + c.uy * 0.22;
        const tz = c.pz - c.fz * 2.0 + c.rz * sx * 0.62 + c.uz * 0.22;
        dx = cam.x - tx; dy = cam.y - ty; dz = cam.z - tz;
        dl = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-3;
        face = -(c.fx * dx + c.fy * dy + c.fz * dz) / dl;
        face = Math.min(1, Math.max(0, (face + 0.3) / 1.0));
        const b = brakeOf(c);
        P[n * 4] = tx; P[n * 4 + 1] = ty; P[n * 4 + 2] = tz; P[n * 4 + 3] = (0.45 + b * 0.4) * Math.min(1, Math.max(0.3, (dl - 2) / 8));
        C[n * 4] = 1.0; C[n * 4 + 1] = 0.08; C[n * 4 + 2] = 0.04; C[n * 4 + 3] = (headOn * 0.7 + b * (0.6 + headOn)) * face;
        n++;
      }
    }
    // fixed lamps (the summit floodlights)
    if (this.staticOn > 0.01) {
      for (const l of this.staticLamps) {
        const dx = cam.x - l.x, dy = cam.y - l.y, dz = cam.z - l.z;
        const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
        P[n * 4] = l.x; P[n * 4 + 1] = l.y; P[n * 4 + 2] = l.z; P[n * 4 + 3] = 2.6 * Math.min(1, Math.max(0.3, dl / 30));
        C[n * 4] = 1.0; C[n * 4 + 1] = 0.82; C[n * 4 + 2] = 0.55; C[n * 4 + 3] = this.staticOn * 1.2;
        n++;
      }
    }
    this.flareGeo.instanceCount = n;
    this.flarePos.needsUpdate = true;
    this.flareCol.needsUpdate = true;
  }

  upload(ambient) {
    this.smoke.mat.uniforms.uAmb.value.copy(ambient);
    for (const w of [this.rain, this.snow, this.rainFar, this.snowFar]) w.material.uniforms.uAmb.value.copy(ambient);
    this.smoke.upload();
    this.glow.upload();
  }
}

// Tyre marks: a ring buffer of thin quads laid down where wheels slide.
export class SkidMarks {
  constructor(scene, n) {
    this.n = n;
    this.pos = new Float32Array(n * 4 * 3);
    this.aux = new Float32Array(n * 4 * 2); // strength, birth time
    const idx = new (n * 4 > 65535 ? Uint32Array : Uint16Array)(n * 6);
    for (let i = 0; i < n; i++) {
      const a = i * 4;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    this.pAttr = new THREE.BufferAttribute(this.pos, 3);
    this.aAttr = new THREE.BufferAttribute(this.aux, 2);
    this.pAttr.setUsage(THREE.DynamicDrawUsage);
    this.aAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pAttr);
    g.setAttribute('aux', this.aAttr);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: atmo.u.uTime, uSnow: atmo.u.uSnow },
      vertexShader: /* glsl */ `
        attribute vec2 aux;
        uniform float uTime;
        varying float vA;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vA = aux.x * (1.0 - smoothstep(25.0, 60.0, uTime - aux.y));
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          gl_FragColor = vec4(0.05, 0.04, 0.035, vA * 0.55);
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, fog: true,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    patchMaterial(mat);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.next = 0;
    this.last = new Float32Array(6 * 4 * 4); // per car per wheel: x, y, z, on
    this.lo = 1e9; this.hi = -1;
  }

  // Lay marks under a car's wheels when they slide.
  add(car, time) {
    const base = car.id * 16;
    for (let w = 0; w < 4; w++) {
      const o = base + w * 4;
      const slide = car.wContact[w] ? car.wSlip[w] : 0;
      const on = slide > 2.5 && car.speed > 3;
      const x = car.wPos[w * 3], y = car.wPos[w * 3 + 1] + 0.04, z = car.wPos[w * 3 + 2];
      if (!on) { this.last[o + 3] = 0; continue; }
      if (!this.last[o + 3]) { this.last[o] = x; this.last[o + 1] = y; this.last[o + 2] = z; this.last[o + 3] = 1; continue; }
      const dx = x - this.last[o], dz = z - this.last[o + 2];
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.36) continue;
      if (d2 > 25) { this.last[o] = x; this.last[o + 1] = y; this.last[o + 2] = z; continue; }
      const l = Math.sqrt(d2);
      const px = (-dz / l) * 0.13, pz = (dx / l) * 0.13;
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      const p = this.pos, a = this.aux, k = i * 12;
      p[k] = this.last[o] - px; p[k + 1] = this.last[o + 1]; p[k + 2] = this.last[o + 2] - pz;
      p[k + 3] = this.last[o] + px; p[k + 4] = this.last[o + 1]; p[k + 5] = this.last[o + 2] + pz;
      p[k + 6] = x - px; p[k + 7] = y; p[k + 8] = z - pz;
      p[k + 9] = x + px; p[k + 10] = y; p[k + 11] = z + pz;
      const st = Math.min(1, (slide - 2.5) / 6);
      for (let v = 0; v < 4; v++) { a[i * 8 + v * 2] = st; a[i * 8 + v * 2 + 1] = time; }
      if (i < this.lo) this.lo = i;
      if (i > this.hi) this.hi = i;
      this.last[o] = x; this.last[o + 1] = y; this.last[o + 2] = z;
    }
  }

  upload() {
    if (this.hi < 0) return;
    this.pAttr.clearUpdateRanges(); this.aAttr.clearUpdateRanges();
    this.pAttr.addUpdateRange(this.lo * 12, (this.hi - this.lo + 1) * 12);
    this.aAttr.addUpdateRange(this.lo * 8, (this.hi - this.lo + 1) * 8);
    this.pAttr.needsUpdate = true; this.aAttr.needsUpdate = true;
    this.lo = 1e9; this.hi = -1;
  }

  clear() {
    this.aux.fill(0);
    this.aAttr.clearUpdateRanges();
    this.aAttr.needsUpdate = true;
    this.last.fill(0);
  }
}
