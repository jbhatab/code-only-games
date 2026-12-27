// The guns and gloves seen in first person. Drawn in a second pass with their own camera (so they never clip into
// walls), lit by the same foundry lights. Motion is springs driven by the simulation: recoil, look sway, step bob,
// landing, slides and dashes, plus a choreographed reload, pump and vent for each gun.

import * as THREE from 'three';
import { kitMaterial } from './kit.js';
import { U } from './shaderlib.js';
import { PARTS, ANCHORS, WRISTS, ATLAS, GEO as GEO_BLOB } from './gen/viewmodels.js';
import { clamp, smooth, easeInOut, easeOut } from '../core/util.js';
import { WEAPONS } from '../sim/weapons.js';
import { Hands } from './hands.js';

// where each gun sits in front of the eye (camera space)
const HIP = [new THREE.Vector3(0.115, -0.15, -0.42), new THREE.Vector3(0.12, -0.165, -0.42), new THREE.Vector3(0.11, -0.155, -0.42)];

// The guns and gloves get a soft key from over the left shoulder and a cold rim from the right in view space, so they
// read in the darkest corner, and a little less of the bright hall in their reflections.
// They draw in the same pass as the hall with the main camera's view, but their own projection (narrower lens, depth
// squeezed into the front of the buffer so they never clip into walls).
const VM_LIGHT = (sh) => {
  sh.vertexShader = 'uniform mat4 uVmProj;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  gl_Position = uVmProj * mvPosition;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */`
    radiance *= 0.55;
    {
      // a soft studio around the gun in its reflections (a dark floor, a lit ceiling, two soft boxes where the key
      // and rim lights are) so bare metal reads as metal in the darkest corner, as first person rigs are lit
      vec3 Rv = reflect(-geometryViewDir, geometryNormal);
      float sh = mix(48.0, 3.0, material.roughness);
      vec3 studio = mix(vec3(0.02, 0.022, 0.026), vec3(0.17, 0.16, 0.15), smoothstep(-0.4, 0.9, Rv.y));
      studio += vec3(1.1, 1.0, 0.85) * pow(saturate(dot(Rv, normalize(vec3(-0.45, 0.75, 0.5)))), sh) * (sh * 0.03 + 0.1);
      studio += vec3(0.3, 0.42, 0.7) * pow(saturate(dot(Rv, normalize(vec3(0.8, 0.15, -0.45)))), sh) * (sh * 0.012 + 0.04);
      radiance += studio;
    }
    {
      IncidentLight vk; vk.visible = true;
      vk.direction = normalize(vec3(-0.45, 0.75, 0.5)); vk.color = vec3(1.5, 1.38, 1.22);
      RE_Direct(vk, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      vk.direction = normalize(vec3(0.8, 0.15, -0.45)); vk.color = vec3(0.35, 0.5, 0.85);
      RE_Direct(vk, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      vk.direction = normalize(vec3(-0.3, -0.6, 0.6)); vk.color = vec3(0.12, 0.15, 0.2);
      RE_Direct(vk, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.03, 0.035, 0.045);
    }
    #include <lights_fragment_end>`);
};

// A reflex sight's window: anti reflection coated glass. What is behind it comes through dimmed and tinted (the blend
// multiplies the frame by a constant colour), the hall reflects in it by Fresnel (sampled from the sharp cube the
// view renders for the environment), and the reticle (a dot in a ring) is lit by the emitter. A reflex reticle sits
// at infinity, so it moves against the glass as the eye moves off the sight's axis; from the hip that would put it
// off the glass, so it only drifts a little toward where the axis meets it.
function lensMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: { uVmProj: U.uVmProj, tEnv: { value: null }, uEnvOn: { value: 0 }, uTime: U.uTime, uDot: { value: 1 } },
    vertexShader: /* glsl */`
      uniform mat4 uVmProj;
      varying vec3 vW, vN, vO, vEyeO;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vO = position;
        vEyeO = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = uVmProj * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform samplerCube tEnv; uniform float uEnvOn, uTime, uDot;
      varying vec3 vW, vN, vO, vEyeO;
      float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        vec3 V = normalize(vW - cameraPosition);
        vec3 N = normalize(vN); if (dot(N, V) > 0.0) N = -N;
        float c = clamp(-dot(N, V), 0.0, 1.0);
        // coated glass: a little reflection head on, much more at a glance; smudges where it is handled
        float smudge = vn(vO.xy * 900.0) * 0.6 + vn(vO.xy * 2600.0 + 7.0) * 0.4;
        float F = 0.035 + 0.965 * pow(1.0 - c, 5.0);
        F *= 0.75 + 0.6 * smoothstep(0.45, 0.8, smudge);
        vec3 R = reflect(V, N);
        vec3 env = uEnvOn > 0.5 ? textureCube(tEnv, R).rgb : mix(vec3(0.05, 0.045, 0.04), vec3(0.6, 0.62, 0.7), smoothstep(-0.2, 0.8, R.y));
        vec3 col = env * F * vec3(0.8, 1.0, 0.85) * 1.6;
        // the reticle: the glass centre, nudged toward where the sight's axis from the eye meets the glass
        vec2 ctr = vec2(0.0, 0.118) + clamp((vEyeO.xy - vec2(0.0, 0.118)) * 0.06, vec2(-0.004), vec2(0.004));
        float r = length(vO.xy - ctr) * 1000.0;
        float dotm = smoothstep(0.75, 0.35, r);
        float ring = smoothstep(0.32, 0.12, abs(r - 5.0)) * step(0.0, abs(atan(vO.y - ctr.y, vO.x - ctr.x) + 1.5708) - 0.28);
        float halo = exp(-r * 0.9) * 0.35;
        float flick = 0.95 + 0.05 * sin(uTime * 60.0);
        col += vec3(4.0, 0.22, 0.1) * (dotm * 1.4 + ring * 0.9 + halo) * uDot * flick;
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true, depthWrite: false,
  });
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.ConstantColorFactor;
  m.blendColor = new THREE.Color(0.62, 0.7, 0.72);
  return m;
}

// Every part's arrays arrive as one packed blob; loadParts() (awaited before the viewmodel is built) slices it.
async function inflate(b64) {
  const bin = atob(b64);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}
let partsLoaded = null;
export function loadParts() {
  if (partsLoaded) return partsLoaded;
  partsLoaded = inflate(GEO_BLOB).then((raw) => {
    const buf = raw.buffer;
    for (const name in PARTS) {
      const P = PARTS[name], a = P.at, nv = P.nv;
      P.p = new Int16Array(buf, a.p, nv * 3);
      P.n = new Int8Array(buf, a.n, nv * 3);
      P.c = new Uint8Array(buf, a.c, nv * 3);
      P.u = new Uint16Array(buf, a.u, nv * 2);
      P.i = P.big ? new Uint32Array(buf, a.i, P.ni) : new Uint16Array(buf, a.i, P.ni);
    }
  });
  return partsLoaded;
}

// decode a quantized part into a geometry (cached)
const GEO = {};
export function partGeo(name) {
  if (GEO[name]) return GEO[name];
  const P = PARTS[name];
  const n = P.nv;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) pos[i] = P.p[i] * P.s;
  const col = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = P.c[i * 3]; col[i * 3 + 1] = P.c[i * 3 + 1]; col[i * 3 + 2] = P.c[i * 3 + 2] * 16 + 8; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(P.n, 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  g.setAttribute('aVmUv', new THREE.BufferAttribute(P.u, 2, true));
  g.setIndex(new THREE.BufferAttribute(P.i, 1));
  g.computeBoundingSphere();
  GEO[name] = g;
  return g;
}

// The baked detail atlas (blender/viewmodels.py): planar channels, rows stored as differences from the left
// neighbour, zlib, base64. Decoded once at load with the browser's own inflate.
async function unpack(b64, w, h, ch) {
  const bin = atob(b64);
  const z = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) z[i] = bin.charCodeAt(i);
  const raw = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const out = new Uint8Array(w * h * ch);
  for (let c = 0; c < ch; c++) {
    const base = c * w * h;
    for (let y = 0; y < h; y++) {
      let acc = 0, o = y * w * ch + c;
      const row = base + y * w;
      for (let x = 0; x < w; x++, o += ch) { acc = (acc + raw[row + x]) & 255; out[o] = acc; }
    }
  }
  return out;
}

class Spring {
  constructor(k, d) { this.k = k; this.d = d; this.x = new THREE.Vector3(); this.v = new THREE.Vector3(); }
  step(dt, tx = 0, ty = 0, tz = 0) {
    this.v.x += ((tx - this.x.x) * this.k - this.v.x * this.d) * dt;
    this.v.y += ((ty - this.x.y) * this.k - this.v.y * this.d) * dt;
    this.v.z += ((tz - this.x.z) * this.k - this.v.z * this.d) * dt;
    this.x.addScaledVector(this.v, dt);
  }
  kick(x, y, z) { this.v.x += x; this.v.y += y; this.v.z += z; }
}

export class Viewmodel {
  constructor(view, T) {
    this.view = view; this.T = T;
    this.root = new THREE.Group();
    this.guns = [];
    this.heatU = [{ value: 0 }, { value: 0 }, { value: 0 }];
    this.glowU = [{ value: 0 }, { value: 0 }, { value: 0 }];
    this.posS = new Spring(260, 22); this.rotS = new Spring(240, 20); this.swayS = new Spring(120, 16);
    this.kickS = new Spring(420, 30); this.kickR = new Spring(380, 26);
    this.bobT = 0; this.lastYaw = 0; this.lastPitch = 0; this.flashT = 0; this.flashW = 0;
    this.cur = 0; this.layout = { x: 0, y: 0, z: 0, s: 1 };
    this.tmp = new THREE.Vector3(); this.tmp2 = new THREE.Vector3(); this.tmpQ = new THREE.Quaternion(); this.tmpM = new THREE.Matrix4();
    this.pose = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, lower: 0 };
    this.reloadPose = { rx: 0, ry: 0, rz: 0, px: 0, py: 0, pz: 0 };
    this.time = 0; this.trigger = 0; this.charge = 0; this.ventOpen = 0; this.pump = 0; this.magOut = 0; this.handle = 0;
    this.leftT = new THREE.Vector3(); this.leftGrip = 'fore';
  }

  build(camera) {
    this.camera = camera;
    camera.add(this.root);
    this.atlas = { tVmMap: { value: null }, tVmAO: { value: null }, uVmMapOn: { value: 0 } };
    this.atlasReady = this.loadAtlas().catch(() => { this.atlas.uVmMapOn.value = 0; });
    const mats = [0, 1, 2].map((i) => kitMaterial(this.T, { heatUniform: this.heatU[i], glowUniform: this.glowU[i], grimeScale: 9, key: i === 2 ? 'vm-lance' : 'vm', lance: i === 2, noAO: true, detail: this.atlas, onShader: VM_LIGHT }));
    this.mats = mats;
    this.handMat = kitMaterial(this.T, { grimeScale: 12, key: 'hand', noAO: true, detail: this.atlas, onShader: VM_LIGHT });
    this.lensMat = lensMaterial();
    this.lensU = this.lensMat.uniforms;
    this.guns = [this.buildGun(0, mats[0]), this.buildGun(1, mats[1]), this.buildGun(2, mats[2])];
    for (const g of this.guns) { g.group.visible = false; this.root.add(g.group); }
    this.guns[0].group.visible = true;
    // muzzle flash: crossed quads with a procedural star
    const fg = new THREE.BufferGeometry();
    const P = [], UV = [];
    const quad = (ax, ay, az, bx, by, bz) => {
      // quad spanning along -Z (length) and a side axis
      const v = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]];
      for (const [s, t] of v) { P.push(ax * s, ay * s, -t * 1.0); UV.push((s + 1) / 2, t); }
    };
    quad(1, 0, 0); quad(0, 1, 0); quad(0.707, 0.707, 0); quad(-0.707, 0.707, 0);
    // a front facing star disc
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      P.push(0, 0, 0, Math.cos(a0), Math.sin(a0), 0, Math.cos(a1), Math.sin(a1), 0);
      UV.push(0.5, -1, 0.5 + Math.cos(a0) * 0.5, -2, 0.5 + Math.cos(a1) * 0.5, -2);
    }
    fg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    this.flashMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(3, 1.6, 0.6) }, uSeed: { value: 0 }, uA: { value: 1 }, uVmProj: U.uVmProj },
      vertexShader: `uniform mat4 uVmProj; varying vec2 vUv; void main() { vUv = uv; gl_Position = uVmProj * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uSeed, uA; varying vec2 vUv;
        float h(float x) { return fract(sin(x * 91.3 + uSeed * 17.0) * 43758.5); }
        void main() {
          float a;
          if (vUv.y < -0.5) { float r = vUv.y < -1.5 ? 1.0 : 0.0; a = 1.0 - r; a = mix(1.0, 0.0, -(vUv.y + 1.0)); }
          else {
            float x = abs(vUv.x - 0.5) * 2.0;
            float t = vUv.y;
            float width = (1.0 - t) * (0.6 + 0.4 * h(floor(t * 6.0)));
            a = smoothstep(width, width * 0.3, x) * (1.0 - t) * (0.7 + 0.3 * h(floor(t * 12.0) + 3.0));
          }
          vec3 c = mix(uColor, vec3(4.0, 3.6, 3.0), a * a);
          gl_FragColor = vec4(c * a * uA, a * uA);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.flash = new THREE.Mesh(fg, this.flashMat);
    this.flash.visible = false; this.flash.renderOrder = 20;
    this.root.add(this.flash);

    this.hands = new Hands(this.T, this.handMat);
    this.hands.build(this.root);
    this.root.traverse((o) => { o.layers.set(1); o.frustumCulled = false; if (o.isMesh && !o.material.transparent) o.renderOrder = -10; });
    // (the sight's glass stays out of the guns' depth prepass: the haze and light shafts behind it must still be laid
    // over the hall that shows through it)
    for (const g of this.guns) if (g.lens) g.lens.layers.set(2);
  }

  async loadAtlas() {
    if (!ATLAS || typeof DecompressionStream === 'undefined') return;
    const n = ATLAS.size, a = ATLAS.aoSize;
    const [map, ao] = await Promise.all([unpack(ATLAS.map, n, n, 4), unpack(ATLAS.ao, a, a, 1)]);
    const r = this.view.renderer;
    const mk = (data, s, fmt) => {
      const t = new THREE.DataTexture(data, s, s, fmt, THREE.UnsignedByteType);
      t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
      t.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy()); t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
      return t;
    };
    this.atlas.tVmMap.value = mk(map, n, THREE.RGBAFormat);
    this.atlas.tVmAO.value = mk(ao, a, THREE.RedFormat);
    this.atlas.uVmMapOn.value = 1;
  }

  // ---------------- gun models (made in blender/viewmodels.py) ----------------
  buildGun(i, mat) {
    const key = ['rivet', 'cannon', 'lance'][i];
    const A = ANCHORS[key];
    const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    const g = new THREE.Group();
    const part = (name) => { const m = new THREE.Mesh(partGeo(name), mat); const o = PARTS[name].o; m.position.set(o[0], o[1], o[2]); g.add(m); return m; };
    const gun = { group: g, key, muzzle: v3(A.muzzle), eject: v3(A.eject), hip: HIP[i].clone() };
    gun.body = part(key + 'Body');
    if (i === 0 && PARTS.rivetLens) {
      // the reflex sight's window: drawn after the gun, it dims and tints what is behind it and adds its reflection
      const m = new THREE.Mesh(partGeo('rivetLens'), this.lensMat); const o = PARTS.rivetLens.o;
      m.position.set(o[0], o[1], o[2]); m.renderOrder = 5; g.add(m); gun.lens = m;
    }
    if (i === 0) { gun.mag = part('rivetMag'); gun.magHome = gun.mag.position.clone(); gun.handle = part('rivetHandle'); gun.handleHome = gun.handle.position.clone(); }
    if (i === 1) { gun.pump = part('cannonPump'); gun.pumpHome = gun.pump.position.clone(); }
    if (i === 2) { gun.vent = part('lanceVent'); }
    // gloves are modelled on the grips; pivot them at the wrists so the left one can travel during reloads
    const W = WRISTS[key];
    for (const side of ['R', 'L']) {
      const geo = partGeo(key + 'Hand' + side).clone();
      const w = W[side];
      geo.translate(-w[0], -w[1], -w[2]);
      const m = new THREE.Mesh(geo, this.handMat);
      m.position.set(w[0], w[1], w[2]);
      g.add(m);
      gun['hand' + side] = m; gun['wrist' + side] = v3(w);
    }
    return gun;
  }

  setLayout(aspect) {
    // portrait screens pull the gun toward the middle and down so it frames the bottom
    if (aspect < 0.8) this.layout = { x: -0.035, y: -0.065, z: -0.07, s: 1 };
    else this.layout = { x: 0, y: 0, z: 0, s: 1 };
  }

  // ---------------- simulation side (fixed tick) ----------------
  tick(dt, game) {
    this.time += dt;
    const p = game.player, ar = game.arsenal;
    for (let i = 0; i < game.nev; i++) {
      const e = game.events[i];
      if (e.type === 'fire') this.onFire(e.x, e.z, game);
      else if (e.type === 'land' && !e.ref) { this.posS.kick(0, -0.25 * e.a - 0.05, 0); this.rotS.kick(-0.6 * e.a, 0, 0); }
      else if (e.type === 'jump' || e.type === 'djump') { this.posS.kick(0, 0.12, 0); this.rotS.kick(0.4, 0, 0); }
      else if (e.type === 'dash') { this.posS.kick(0, -0.05, 0.5); this.rotS.kick(-0.3, 0, 0); }
      else if (e.type === 'slide') { this.rotS.kick(0, 0, 1.2); }
      else if (e.type === 'magin') { this.posS.kick(0, 0.15, 0); this.rotS.kick(0.5, 0, 0); }
      else if (e.type === 'shellin') { this.posS.kick(0, 0.06, -0.05); }
      else if (e.type === 'pump') { this.posS.kick(0, 0, 0.1); }
      else if (e.type === 'hurt') { this.rotS.kick((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2); }
      else if (e.type === 'magout') {}
    }
    // look sway: the gun lags behind the view
    let dyaw = p.yaw - this.lastYaw; if (dyaw > Math.PI) dyaw -= Math.PI * 2; if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const dp = p.pitch - this.lastPitch;
    this.lastYaw = p.yaw; this.lastPitch = p.pitch;
    this.swayS.kick(clamp(-dyaw, -0.2, 0.2) * 9, clamp(-dp, -0.2, 0.2) * 9, 0);
    this.swayS.step(dt);
    // walk bob
    const sp = p.grounded && !p.sliding ? Math.min(1, p.speedH / 9.4) : 0;
    this.bobT += dt * (5.2 + sp * 4.6) * (sp > 0.05 ? 1 : 0.25);
    const bx = Math.sin(this.bobT) * 0.012 * sp, by = -Math.abs(Math.cos(this.bobT)) * 0.012 * sp;
    const breathe = Math.sin(this.time * 1.6) * 0.0025;
    // slide and air poses
    const slide = p.sliding ? 1 : 0;
    const air = p.grounded ? 0 : clamp(p.vy * 0.02, -0.08, 0.06);
    this.posS.step(dt, bx - slide * 0.02, by + breathe - slide * 0.03 + air * 0.4, slide * 0.03);
    this.rotS.step(dt, -air * 1.2, 0, slide * 0.32 + (p.dashT > 0 ? 0.0 : 0));
    this.kickS.step(dt); this.kickR.step(dt);
    // weapon state animation
    this.cur = ar.cur;
    const s = ar.st[ar.cur];
    const w = WEAPONS[ar.cur];
    this.trigger = ar.trigger;
    this.flashT = Math.max(0, this.flashT - dt);
    // swap: lower then raise
    let lower = 0;
    if (ar.swapT > 0) lower = ar.swapT > 0.2 ? smooth((0.36 - ar.swapT) / 0.16) : smooth(ar.swapT / 0.2);
    this.pose.lower = lower;
    // reloads
    const R = this.reloadPose; R.rx = 0; R.ry = 0; R.rz = 0; R.px = 0; R.py = 0; R.pz = 0;
    this.leftGrip = 'fore'; this.magOut = 0; this.handle = 0; this.pump = 0; this.ventOpen = 0;
    if (ar.cur === 0 && s.reloadT > 0) {
      const t = 1 - s.reloadT / w.reload;
      const tilt = smooth(clamp(t / 0.15, 0, 1)) * (1 - smooth(clamp((t - 0.82) / 0.18, 0, 1)));
      R.rz = -0.45 * tilt; R.rx = 0.3 * tilt; R.ry = 0.12 * tilt; R.px = -0.03 * tilt; R.py = 0.03 * tilt;
      // mag: out 0.15-0.3, away, new mag in 0.42-0.58, handle 0.66-0.8
      if (t < 0.15) this.magOut = 0;
      else if (t < 0.32) this.magOut = smooth((t - 0.15) / 0.17);
      else if (t < 0.58) this.magOut = 1 - smooth(clamp((t - 0.42) / 0.16, 0, 1));
      else this.magOut = 0;
      this.magAway = t > 0.3 && t < 0.44;
      this.leftGrip = t > 0.1 && t < 0.62 ? 'mag' : t >= 0.62 && t < 0.84 ? 'handle' : 'fore';
      this.leftPhase = t;
      if (t > 0.66 && t < 0.82) this.handle = Math.sin((t - 0.66) / 0.16 * Math.PI);
      if (t > 0.24 && !this.magDropped) { this.magDropped = true; this.dropMag = true; }
    } else this.magDropped = false;
    if (ar.cur === 1) {
      if (s.reloadStage > 0) {
        const st = s.reloadStage;
        const k = st === 1 ? smooth(1 - s.reloadT / w.reloadStart) : st === 3 ? 1 - smooth(1 - s.reloadT / w.reloadEnd) : 1;
        R.rz = -0.45 * k; R.rx = 0.12 * k; R.px = 0.02 * k; R.py = 0.025 * k;
        if (st === 2) { this.leftGrip = 'shell'; this.leftPhase = 1 - s.reloadT / w.reloadShell; }
        if (st === 3) { this.pump = Math.sin(clamp(1 - s.reloadT / w.reloadEnd, 0, 1) * Math.PI); }
      } else if (s.pumpT > 0) {
        const t = 1 - s.pumpT / 0.55;
        if (t > 0.25) this.pump = Math.sin(clamp((t - 0.25) / 0.6, 0, 1) * Math.PI);
        if (t > 0.45 && !this.shellOut) { this.shellOut = true; this.ejectCannonShell = true; }
      } else this.shellOut = false;
    }
    if (ar.cur === 2) {
      this.charge = s.charge;
      if (s.venting > 0) {
        const dur = s.overheated ? w.overVent : w.vent;
        const t = 1 - s.venting / dur;
        const k = smooth(clamp(t / 0.2, 0, 1)) * (1 - smooth(clamp((t - 0.8) / 0.2, 0, 1)));
        R.rz = 0.7 * k; R.rx = 0.25 * k; R.py = 0.03 * k; R.px = -0.02 * k;
        this.ventOpen = k;
        this.leftGrip = 'vent'; this.leftPhase = t;
        if (Math.random() < dt * 30 * k) this.wantSteam = true;
      }
      // charging shake
      if (s.charge > 0) { this.kickS.kick((Math.random() - 0.5) * s.charge * 0.4, (Math.random() - 0.5) * s.charge * 0.4, 0); }
    } else this.charge = 0;
    // heat glow
    for (let i = 0; i < 3; i++) this.heatU[i].value += (ar.st[i].heat - this.heatU[i].value) * Math.min(1, dt * 12);
    this.glowU[2].value = this.charge * 2.5 + (ar.st[2].venting > 0 ? 0 : 0.3);
    this.glowU[0].value = 0.4; this.glowU[1].value = 0.2;
  }

  onFire(w, c, game) {
    if (w === 0) { this.kickS.kick((Math.random() - 0.5) * 0.15, 0.1, 1.3); this.kickR.kick(1.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1.2); this.flashW = 0.7; }
    else if (w === 1) { this.kickS.kick(0, 0.5, 4.2); this.kickR.kick(9, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 2); this.flashW = 1.6; }
    else { this.kickS.kick(0, 0.3, 1.2 + c * 3); this.kickR.kick(2 + c * 6, 0, (Math.random() - 0.5)); this.flashW = 0.6 + c * 0.8; }
    this.flashT = w === 1 ? 0.06 : 0.04;
    this.flashSeed = Math.random();
    this.flashKind = w;
  }

  // ---------------- drawing side ----------------
  apply(game, camera) {
    const ar = game.arsenal;
    const g = this.guns[this.cur];
    for (let i = 0; i < 3; i++) this.guns[i].group.visible = i === this.cur;
    const L = this.layout, R = this.reloadPose;
    const k = this.kickS.x, kr = this.kickR.x, ps = this.posS.x, rs = this.rotS.x, sw = this.swayS.x;
    const lower = this.pose.lower;
    const gp = g.group.position, gr = g.group.rotation;
    gp.set(g.hip.x + L.x + ps.x + sw.x * 0.02 + R.px + k.x * 0.01, g.hip.y + L.y + ps.y + sw.y * 0.02 + R.py - lower * 0.25 + k.y * 0.01, g.hip.z + L.z + ps.z + R.pz + k.z * 0.025);
    gr.set(rs.x * 0.1 + sw.y * 0.05 + R.rx + kr.x * 0.022 - lower * 0.9 + (this.inspectRX || 0), sw.x * 0.06 + R.ry + kr.y * 0.02 + 0.02 + (this.inspectRY || 0), rs.z * 0.1 + R.rz + kr.z * 0.02 + sw.x * 0.04, 'YXZ');
    // moving parts
    if (this.cur === 0) {
      g.mag.position.copy(g.magHome); g.mag.position.y -= this.magOut * 0.16; g.mag.position.z += this.magOut * 0.02;
      g.mag.visible = !this.magAway;
      g.handle.position.copy(g.handleHome); g.handle.position.z += this.handle * 0.05;
    } else if (this.cur === 1) {
      g.pump.position.copy(g.pumpHome); g.pump.position.z += this.pump * 0.08;
    } else {
      g.vent.rotation.x = -this.ventOpen * 1.1;
    }
    // muzzle flash
    const f = this.flash;
    if (this.flashT > 0) {
      f.visible = true;
      this.tmp.copy(g.muzzle).applyEuler(gr).add(gp);
      f.position.copy(this.tmp);
      f.quaternion.setFromEuler(gr);
      f.rotateZ(this.flashSeed * 6.28);
      const s = this.flashW * (0.7 + this.flashSeed * 0.5);
      f.scale.set(0.06 * s, 0.06 * s, 0.22 * s);
      this.flashMat.uniforms.uSeed.value = this.flashSeed;
      this.flashMat.uniforms.uColor.value.set(this.flashKind === 2 ? 0.6 : 3, this.flashKind === 2 ? 1.4 : 1.5, this.flashKind === 2 ? 3 : 0.55);
    } else f.visible = false;
    // hands
    this.hands.apply(this, g, game);
  }

  // muzzle position in world space, corrected so it lines up on screen with the main camera
  // the barrel on screen (uv, 0..1): the muzzle and a point 0.4 m back along the gun, for the heat shimmer
  barrelScreen(a, b) {
    const g = this.guns[this.cur];
    if (!this.camera) return false;
    this.root.updateMatrixWorld(true);
    a.copy(g.muzzle).applyMatrix4(g.group.matrixWorld).project(this.camera);
    b.copy(g.muzzle); b.z += 0.4; b.applyMatrix4(g.group.matrixWorld).project(this.camera);
    a.x = a.x * 0.5 + 0.5; a.y = a.y * 0.5 + 0.5; b.x = b.x * 0.5 + 0.5; b.y = b.y * 0.5 + 0.5;
    return true;
  }

  muzzleWorld(out) {
    const g = this.guns[this.cur];
    if (!this.camera || !this.mainCam) { out.set(0, 0, 0); return out; }
    this.root.updateMatrixWorld(true);
    out.copy(g.muzzle).applyMatrix4(g.group.matrixWorld);
    // project with the view model camera, unproject with the main camera at the same screen point
    out.project(this.camera);
    out.z = 0.2;
    out.unproject(this.mainCam);
    // put it a meter or so in front of the eye along that ray
    this.tmp2.copy(out).sub(this.mainCam.position).normalize();
    out.copy(this.mainCam.position).addScaledVector(this.tmp2, 0.9);
    return out;
  }

  ejectShell(fx, game) {
    const g = this.guns[this.cur];
    if (!this.mainCam) return;
    this.root.updateMatrixWorld(true);
    const p = this.tmp.copy(g.eject).applyMatrix4(g.group.matrixWorld);
    p.project(this.camera); p.z = 0.2; p.unproject(this.mainCam);
    const d = this.tmp2.copy(p).sub(this.mainCam.position).normalize();
    p.copy(this.mainCam.position).addScaledVector(d, 0.7);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.mainCam.quaternion);
    let s = null;
    for (const o of fx.shells) if (!o.on) { s = o; break; }
    if (!s) { if (fx.shells.length >= 40) return; s = {}; fx.shells.push(s); }
    const pl = game.player;
    s.on = true; s.x = p.x; s.y = p.y; s.z = p.z; s.age = 0; s.tinked = false; s.mesh = this.cur === 1 ? 'cshell' : 'shell';
    s.vx = right.x * (2.2 + Math.random()) + pl.vx; s.vy = 2.2 + Math.random() * 1.2; s.vz = right.z * (2.2 + Math.random()) + pl.vz;
    s.rot = Math.random() * 6; s.rv = 20 + Math.random() * 10;
  }

  ventSteam(fx) {
    if (!this.mainCam) return;
    const g = this.guns[this.cur];
    this.root.updateMatrixWorld(true);
    const p = this.tmp.copy(g.eject).applyMatrix4(g.group.matrixWorld);
    p.project(this.camera); p.z = 0.2; p.unproject(this.mainCam);
    const d = this.tmp2.copy(p).sub(this.mainCam.position).normalize();
    p.copy(this.mainCam.position).addScaledVector(d, 0.8);
    fx.steam(p.x, p.y, p.z, 8, 0.25, 0, 1.5, 0);
  }

  // per frame extras that need fx (mag drops, cannon shells, vent steam)
  frameFx(fx, game) {
    if (this.dropMag) {
      this.dropMag = false;
      const g = this.guns[0];
      this.root.updateMatrixWorld(true);
      const p = this.tmp.copy(g.mag.position).applyMatrix4(g.group.matrixWorld);
      p.project(this.camera); p.z = 0.2; p.unproject(this.mainCam);
      const d = this.tmp2.copy(p).sub(this.mainCam.position).normalize();
      p.copy(this.mainCam.position).addScaledVector(d, 0.6);
      const pl = game.player;
      fx.addDebris('mag', p.x, p.y, p.z, [0, 0, 0, 1], pl.vx * 0.8, -1, pl.vz * 0.8, false);
    }
    if (this.ejectCannonShell) { this.ejectCannonShell = false; this.ejectShell(fx, game); }
    if (this.wantSteam) { this.wantSteam = false; this.ventSteam(fx); }
  }
}
