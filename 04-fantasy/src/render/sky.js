// The sky world: a painted dome with a low gold sun, a sea of clouds below, billowing cloud banks,
// shafts of light, drifting petals, circling birds and waterfalls pouring into nothing.
import * as THREE from 'three';
import { U, PAINT_COMMON } from './paint.js';
import { makeRng } from '../core/math.js';

const NOISE = /* glsl */ `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
`;

// A tiling field of billowing cloud density (R) and the same field nudged toward the sun (G), so one
// texture read gives both the shape and which side catches the light.
function makeCloudTexture(size, sunX, sunZ) {
  const P = 8;
  const lat = new Float32Array(P * P * 4 * 4);
  let seed = 99;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const vn = (x, y, per, o) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const w = per * 4;
    const at = (a, b) => lat[(((b % per) + per) % per) * w + ((((a % per) + per) % per) + o * per) % w];
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (x, y, oct, o) => {
    let s = 0, amp = 0.5, per = P, f = 1;
    for (let i = 0; i < oct; i++) { s += amp * vn(x * f, y * f, per * f, (o + i) & 3); amp *= 0.5; f *= 2; }
    return s;
  };
  const field = (u, v) => {
    const x = u * P, y = v * P;
    const wx = fbm(x * 0.5, y * 0.5, 3, 1) - 0.5, wy = fbm(x * 0.5 + 3.1, y * 0.5 + 1.7, 3, 2) - 0.5;
    return fbm(x + wx * 2.2, y + wy * 2.2, 5, 0);
  };
  const data = new Uint8Array(size * size * 4);
  const sl = Math.hypot(sunX, sunZ) || 1;
  const ox = (sunX / sl) * 0.012, oz = (sunZ / sl) * 0.012;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size;
      const a = field(u, v), b = field(u + ox, v + oz);
      const k = (j * size + i) * 4;
      data[k] = Math.max(0, Math.min(255, a * 255));
      data[k + 1] = Math.max(0, Math.min(255, b * 255));
      data[k + 2] = 0;
      data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export class Sky {
  constructor(scene, quality) {
    this.scene = scene;
    this.q = quality;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.uFlash = { value: 0 };
    this.buildDome();
    this.buildSea();
    this.buildBanks();
    this.buildShafts();
    this.buildPetals();
    this.buildBirds();
    this.buildFalls();
  }

  buildDome() {
    const g = new THREE.SphereGeometry(900, 32, 16);
    this.cloudTex = makeCloudTexture(this.q.phone ? 128 : 256, U.uSunDir.value.x, U.uSunDir.value.z);
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, uFlash: this.uFlash, uCloud: { value: this.cloudTex } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        ${PAINT_COMMON}
        ${NOISE}
        uniform float uFlash;
        uniform sampler2D uCloud;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColor(d);
          // billowing cloud masses on a high layer, each lit on the side that faces the sun
          float y = max(d.y, 0.0);
          vec2 p = d.xz / (y + 0.11) * 0.075 + vec2(uTime * 0.0012, uTime * 0.0004);
          vec4 ct = texture(uCloud, p);
          vec4 ct2 = texture(uCloud, p * 2.3 + 0.37);
          float st = texture(uBrush, p * vec2(2.2, 3.4)).r;
          float n = ct.r * 0.75 + ct2.r * 0.25;
          float nl = ct.g * 0.75 + ct2.g * 0.25;
          float band = smoothstep(0.01, 0.12, d.y) * (1.0 - smoothstep(0.45, 0.85, d.y));
          float cl = smoothstep(0.44, 0.68, n + (st - 0.5) * 0.08) * band;
          float sd = max(dot(d, uSunDir), 0.0);
          float litK = clamp((n - nl) * 9.0 + 0.45 + pow(sd, 2.0) * 0.4, 0.0, 1.0);
          vec3 lit = mix(vec3(1.0, 0.9, 0.78), uSunCol * 1.2, pow(sd, 3.0));
          vec3 shade = mix(uShadowCol * 1.1, vec3(0.86, 0.76, 0.82), 0.35);
          vec3 ccol = mix(shade, lit, smoothstep(0.2, 0.85, litK + (st - 0.5) * 0.2));
          ccol += uSunCol * pow(sd, 12.0) * smoothstep(0.62, 0.45, n) * 0.6;
          c = mix(c, ccol, cl * 0.92);
          // the sun: a soft disc with a halo that bleeds into the clouds
          float disc = smoothstep(0.9975, 0.999, sd);
          c += vec3(1.0, 0.95, 0.82) * disc * (1.0 - uStorm * 0.8);
          c += uSunCol * pow(sd, 220.0) * 0.8;
          // storm: violet, heavy, flickering
          vec3 storm = mix(vec3(0.24, 0.2, 0.33), vec3(0.62, 0.42, 0.42), smoothstep(-0.1, 0.4, 1.0 - d.y) * 0.7);
          storm = mix(storm, vec3(0.95, 0.6, 0.35), pow(sd, 4.0) * 0.6);
          float sc = fbm(p * 0.6 + vec2(uTime * 0.05, uTime * 0.02));
          storm *= 0.75 + sc * 0.5;
          c = mix(c, storm, uStorm * smoothstep(-0.2, 0.15, d.y));
          c += vec3(0.8, 0.8, 1.0) * uFlash * smoothstep(0.0, 0.5, d.y) * (0.5 + sc);
          gl_FragColor = vec4(c, 1.0);
        }`,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.dome = new THREE.Mesh(g, mat);
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    this.group.add(this.dome);
  }

  buildSea() {
    const g = new THREE.PlaneGeometry(2400, 2400, 1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U },
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        ${PAINT_COMMON}
        ${NOISE}
        varying vec3 vW;
        void main() {
          vec2 p = vW.xz * 0.012;
          float t = uTime * 0.02;
          float n = fbm(p + vec2(t, t * 0.6));
          float n2 = fbm(p * 2.7 - vec2(t * 1.6, 0.0));
          float st = texture(uBrush, vW.xz * 0.02 + n * 0.2).r;
          float h = n * 0.7 + n2 * 0.3;
          // fake normal from the noise slope, lit like a painted cloud top
          vec3 N = normalize(vec3(dFdx(h) * -40.0, 1.0, dFdy(h) * -40.0));
          float lit = smoothstep(0.35, 0.75, h + (st - 0.5) * 0.25 + dot(N.xz, uSunDir.xz) * 0.6);
          vec3 shade = mix(uShadowCol * 1.2, vec3(0.85, 0.72, 0.78), 0.45);
          vec3 light = mix(vec3(1.0, 0.92, 0.82), uSunCol * 1.1, 0.35);
          vec3 c = mix(shade, light, lit);
          c = mix(c, vec3(0.32, 0.28, 0.42), uStorm * 0.55);
          // aerial haze toward the horizon
          vec3 d = vW - cameraPosition;
          float dist = length(d);
          float f = 1.0 - exp(-dist * 0.0028);
          c = mix(c, skyColor(normalize(d)), clamp(f, 0.0, 0.92));
          gl_FragColor = vec4(c, 1.0);
        }`,
      extensions: {},
    });
    this.sea = new THREE.Mesh(g, mat);
    this.sea.frustumCulled = false;
    this.sea.renderOrder = -5;
    this.group.add(this.sea);
  }

  // Big billowing cloud banks floating on the sea and drifting past the islands.
  buildBanks() {
    const rng = makeRng(31);
    const n = this.q.phone ? 54 : 80;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const ip = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      const r = 40 + Math.pow(rng(), 0.7) * 420;
      const high = rng() < 0.2;
      ip[i * 4] = Math.cos(a) * r;
      ip[i * 4 + 1] = high ? -5 + rng() * 60 : -24 + rng() * 10;
      ip[i * 4 + 2] = Math.sin(a) * r;
      ip[i * 4 + 3] = (high ? 30 : 45) + rng() * 70;
    }
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(ip, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U },
      vertexShader: /* glsl */ `
        attribute vec4 aP;
        uniform float uTime;
        varying vec2 vUv; varying vec3 vW; varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = fract(aP.x * 0.013 + aP.z * 0.007);
          vec3 c = aP.xyz + vec3(uTime * 0.6, sin(uTime * 0.1 + vSeed * 6.0) * 0.6, 0.0);
          vec4 mv = viewMatrix * vec4(c, 1.0);
          mv.xy += position.xy * vec2(aP.w, aP.w * 0.55);
          vW = c;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${PAINT_COMMON}
        ${NOISE}
        varying vec2 vUv; varying vec3 vW; varying float vSeed;
        void main() {
          vec2 q = vUv - 0.5;
          // a heap of soft lobes, flat bottomed
          float n = fbm(vUv * 3.0 + vSeed * 17.0);
          float st = texture(uBrush, vUv * vec2(1.4, 0.7) + vSeed).r;
          float lobes = length(q * vec2(1.0, 1.7) - vec2(0.0, -0.12)) - 0.34 - n * 0.16 - (st - 0.5) * 0.06;
          float a = smoothstep(0.08, -0.06, lobes) * smoothstep(-0.42, -0.2, q.y);
          if (a < 0.01) discard;
          // light from the sun side of the heap
          vec3 V = normalize(cameraPosition - vW);
          vec3 sunV = uSunDir - V * dot(uSunDir, V);
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), V));
          vec2 sun2 = vec2(dot(sunV, right), uSunDir.y);
          float side = dot(normalize(q + 0.001), normalize(sun2 + 0.001)) * 0.5 + 0.5;
          float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
          float lit = smoothstep(0.3, 0.85, side * 0.7 + n * 0.5 + q.y * 0.6 + st * 0.2);
          vec3 shade = mix(uShadowCol * 1.25, vec3(0.88, 0.76, 0.8), 0.35);
          vec3 c = mix(shade, mix(vec3(1.0, 0.93, 0.84), uSunCol * 1.2, 0.4), lit);
          c += uSunCol * back * smoothstep(-0.02, 0.06, lobes + 0.05) * 1.2;
          c = mix(c, vec3(0.34, 0.3, 0.44), uStorm * 0.5);
          c = applyFog(c, vW);
          gl_FragColor = vec4(c, a * 0.95);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.banks = new THREE.Mesh(g, mat);
    this.banks.frustumCulled = false;
    this.banks.renderOrder = 2;
    this.group.add(this.banks);
  }

  // Long faint shafts of sunlight slanting down through the cloud gaps.
  buildShafts() {
    const rng = makeRng(8);
    const n = 9;
    const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    const ip = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      ip[i * 4] = -120 + rng() * 240;
      ip[i * 4 + 1] = -30 + rng() * 20;
      ip[i * 4 + 2] = -160 + rng() * 260;
      ip[i * 4 + 3] = 10 + rng() * 22;
    }
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(ip, 4));
    g.instanceCount = n;
    this.shaftMat = new THREE.ShaderMaterial({
      uniforms: { ...U, uShaft: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 aP;
        uniform vec3 uSunDir;
        uniform float uTime;
        varying vec2 vUv; varying float vSeed;
        void main() {
          vUv = uv;
          vSeed = fract(aP.x * 0.1 + aP.z * 0.03);
          vec3 axis = normalize(uSunDir);
          vec3 base = aP.xyz;
          vec3 toCam = normalize(cameraPosition - base);
          vec3 side = normalize(cross(axis, toCam));
          float len = 260.0;
          vec3 p = base + axis * position.y * len + side * position.x * aP.w * (1.0 + position.y * 1.5);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uStorm; uniform float uShaft; uniform vec3 uSunCol; uniform sampler2D uBrush;
        varying vec2 vUv; varying float vSeed;
        void main() {
          float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
          float along = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.4, vUv.y);
          float n = texture(uBrush, vec2(vUv.x * 0.7 + vSeed, vUv.y * 0.3 - uTime * 0.01)).r;
          float pulse = 0.6 + 0.4 * sin(uTime * 0.21 + vSeed * 20.0);
          float a = edge * along * (0.5 + n * 0.7) * pulse * 0.075 * (1.0 - uStorm * 0.6) * uShaft;
          gl_FragColor = vec4(uSunCol * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.shafts = new THREE.Mesh(g, this.shaftMat);
    this.shafts.frustumCulled = false;
    this.shafts.renderOrder = 20;
    this.group.add(this.shafts);
  }

  // Petals wrap around the camera so they are always drifting past: no CPU work at all.
  buildPetals() {
    const n = this.q.phone ? 260 : 420;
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
        varying vec2 vUv; varying vec4 vS; varying float vFade;
        void main() {
          vUv = uv; vS = aS;
          vec3 box = vec3(70.0, 36.0, 70.0);
          vec3 p = aS.xyz * box + uWind * uTime * (0.6 + aS.w * 0.8);
          p += vec3(sin(uTime * 1.3 + aS.w * 30.0), sin(uTime * 0.9 + aS.x * 20.0) * 0.5, cos(uTime * 1.1 + aS.y * 25.0)) * 1.2;
          vec3 c = cameraPosition - box * 0.5;
          p = c + mod(p - c, box);
          float dist = length(p - cameraPosition);
          vFade = smoothstep(34.0, 18.0, dist) * smoothstep(0.6, 2.5, dist) * step(aS.w, uPetalAmt);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float rot = uTime * (1.0 + aS.x * 2.0) + aS.y * 6.28;
          float flip = abs(sin(uTime * (1.5 + aS.z * 2.0) + aS.w * 10.0));
          vec2 o = position.xy * vec2(0.24, 0.16 * (0.3 + flip * 0.7));
          mv.xy += mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * o;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunCol;
        varying vec2 vUv; varying vec4 vS; varying float vFade;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p * vec2(1.0, 1.3)) + abs(p.x) * 0.25;
          float a = smoothstep(1.0, 0.7, d) * vFade;
          if (a < 0.02) discard;
          vec3 c = mix(vec3(0.97, 0.78, 0.84), vec3(1.0, 0.95, 0.88), vS.z);
          c *= mix(vec3(0.85), uSunCol * 1.1, 0.5 + 0.5 * p.y);
          gl_FragColor = vec4(c, a);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.petals = new THREE.Mesh(g, mat);
    this.petals.frustumCulled = false;
    this.petals.renderOrder = 18;
    this.group.add(this.petals);
  }

  // Birds wheel around the Warden's shoulders: tiny wings against a giant tell you its size.
  buildBirds() {
    const n = 18;
    const g = new THREE.InstancedBufferGeometry();
    const wing = new Float32Array([0, 0, 0, -1, 0.15, -0.3, 0, 0, -0.35, 0, 0, 0, 1, 0.15, -0.3, 0, 0, -0.35]);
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
        void main() {
          float r = 26.0 + aS.x * 30.0;
          float sp = 0.18 + aS.y * 0.12;
          float a = uTime * sp + aS.z * 6.28;
          vec3 c = uFlock + vec3(cos(a) * r, sin(uTime * 0.3 + aS.w * 6.0) * 6.0 + aS.w * 18.0, sin(a) * r);
          vec3 fwd = normalize(vec3(-sin(a), 0.0, cos(a)));
          vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
          float flap = sin(uTime * (7.0 + aS.x * 3.0) + aS.w * 20.0);
          vec3 p = position;
          p.y += abs(p.x) * flap * 0.9;
          vec3 w = c + right * p.x * 1.1 + vec3(0.0, p.y, 0.0) + fwd * -p.z * 1.1;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uStorm;
        void main() { gl_FragColor = vec4(mix(vec3(0.24, 0.2, 0.24), vec3(0.12, 0.1, 0.14), uStorm), 1.0); }`,
      side: THREE.DoubleSide,
    });
    this.birds = new THREE.Mesh(g, mat);
    this.birds.frustumCulled = false;
    this.group.add(this.birds);
  }

  // Waterfalls spilling off far islands into the void.
  buildFalls() {
    const spots = [
      [-63, -8, -24, 3.2], [69, 4, -52, 4], [-88, 18, -108, 5], [103, -12, 26, 3], [-54, -30, 74, 2.6],
      [54, -26, 116, 3], [-120, 10, 36, 4], [128, 24, -128, 6], [10, -23, 128, 2.2], [-9, -13.5, 98, 1.8],
    ];
    const pos = [], uv = [], idx = [];
    let vi = 0;
    for (const [x, y, z, w] of spots) {
      const len = 70 + w * 10;
      const yaw = Math.atan2(x, z);
      const cx = Math.cos(yaw), cz = -Math.sin(yaw);
      const segs = 6;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const yy = y - t * len;
        const out = Math.sin(t * 1.4) * 3;
        const ox = Math.sin(yaw) * out, oz = Math.cos(yaw) * out;
        const ww = w * (1 + t * 1.8);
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
        void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        ${PAINT_COMMON}
        varying vec2 vUv; varying vec3 vW;
        void main() {
          float st = texture(uBrush, vec2(vUv.x * 1.2, vUv.y * 1.5 - uTime * 0.35)).r;
          float st2 = texture(uBrush, vec2(vUv.x * 2.3 + 0.5, vUv.y * 3.0 - uTime * 0.6)).g;
          float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
          float a = edge * (0.45 + st * 0.5 + st2 * 0.3) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
          vec3 c = mix(vec3(0.75, 0.85, 0.92), vec3(1.0, 0.97, 0.9), st2);
          c = mix(c * uShadowCol * 1.4, c * uSunCol, 0.6);
          c = applyFog(c, vW);
          gl_FragColor = vec4(c, a * 0.85);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.falls = new THREE.Mesh(g, mat);
    this.falls.renderOrder = 3;
    this.group.add(this.falls);
  }

  update(camera, time) {
    this.dome.position.copy(camera.position);
    this.sea.position.set(camera.position.x, U.uCloudY.value, camera.position.z);
  }
}
