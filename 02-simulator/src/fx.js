// Steam, splashes, flying bits and sparkles. Fixed pools, no allocation while playing.

import * as THREE from 'three';
import * as L from './layout.js';
import { rng, clamp } from './util.js';

const R = rng(1234);

function puffTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const x = c.getContext('2d');
  const img = x.createImageData(s, s);
  // a soft lumpy cloud: radial falloff times a few octaves of value noise
  const r = rng(5);
  const N = 8, grid = [];
  for (let i = 0; i < (N + 1) * (N + 1) * 3; i++) grid.push(r());
  const vn = (u, v, o) => {
    const n = N >> o, fx = u * n, fy = v * n, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const g = (a, b) => grid[((a % (N + 1)) + (b % (N + 1)) * (N + 1)) + o * 81];
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (g(ix, iy) * (1 - sx) + g(ix + 1, iy) * sx) * (1 - sy) + (g(ix, iy + 1) * (1 - sx) + g(ix + 1, iy + 1) * sx) * sy;
  };
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const u = i / s, v = j / s;
    const dx = u - 0.5, dy = v - 0.5;
    const d = Math.sqrt(dx * dx + dy * dy) * 2;
    const n = vn(u, v, 0) * 0.55 + vn(u * 2 % 1, v * 2 % 1, 1) * 0.3 + vn(u * 4 % 1, v * 4 % 1, 2) * 0.15;
    const a = Math.max(0, 1 - d) ** 1.6 * (0.45 + 0.75 * n);
    const k = (j * s + i) * 4;
    img.data[k] = 255; img.data[k + 1] = 255; img.data[k + 2] = 255; img.data[k + 3] = Math.min(255, a * 255);
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Billboard particles drawn as one instanced mesh: steam (normal blend) and sparks (additive).
class Billboards {
  constructor(n, additive, tex) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new Float32Array(n * 4); // x y z size
    this.b = new Float32Array(n * 4); // r g b alpha
    this.c = new Float32Array(n);     // rotation
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(this.a, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aC', new THREE.InstancedBufferAttribute(this.b, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aR', new THREE.InstancedBufferAttribute(this.c, 1).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: tex } },
      vertexShader: `attribute vec4 aP; attribute vec4 aC; attribute float aR; varying vec2 vUv; varying vec4 vC;
        void main() {
          vec2 q = position.xy; float cr = cos(aR), sr = sin(aR); q = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
          vUv = position.xy * 0.5 + 0.5; vC = aC;
          vec4 mv = modelViewMatrix * vec4(aP.xyz, 1.0); mv.xy += q * aP.w; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: additive
        ? `varying vec2 vUv; varying vec4 vC; void main() { vec2 p = vUv * 2.0 - 1.0; float r = length(p);
            float star = max(0.0, 1.0 - abs(p.x * p.y) * 30.0 - r * 0.6) + exp(-r * r * 9.0);
            float a = clamp(star, 0.0, 1.0) * (1.0 - smoothstep(0.85, 1.0, r)) * vC.a; gl_FragColor = vec4(vC.rgb * a, 0.0); }`
        : `uniform sampler2D uTex; varying vec2 vUv; varying vec4 vC; void main() { float a = texture2D(uTex, vUv).a * vC.a; gl_FragColor = vec4(vC.rgb * a, a); }`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.CustomBlending,
    });
    if (!additive) { mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; }
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 9 : 8;
    this.n = n;
  }
  commit(count) {
    const g = this.mesh.geometry;
    g.instanceCount = count;
    g.attributes.aP.needsUpdate = true; g.attributes.aC.needsUpdate = true; g.attributes.aR.needsUpdate = true;
  }
}

export class Fx {
  constructor(view) { this.view = view; this.sim = view.sim; this.time = 0; }

  build() {
    const S = this.view.scene;
    this.steamN = this.view.phone ? 70 : 110;
    this.steam = [];
    for (let i = 0; i < this.steamN; i++) this.steam.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.1, grow: 0.2, rot: 0, vr: 0, a: 0.4, warm: 0 });
    this.steamB = new Billboards(this.steamN, false, puffTexture());
    S.add(this.steamB.mesh);
    this.sparkN = 60;
    this.sparks = [];
    for (let i = 0; i < this.sparkN; i++) this.sparks.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.05, r: 1, g: 1, b: 1 });
    this.sparkB = new Billboards(this.sparkN, true, null);
    S.add(this.sparkB.mesh);
    // solid bits: droplets, scallion flecks, broth splashes
    this.bitN = 120;
    this.bits = [];
    for (let i = 0; i < this.bitN; i++) this.bits.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, s: 0.01, col: new THREE.Color() });
    const bm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, metalness: 0 });
    this.bitIM = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), bm, this.bitN);
    this.bitIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bitIM.frustumCulled = false;
    const w = new THREE.Color(1, 1, 1);
    for (let i = 0; i < this.bitN; i++) { this.bitIM.setColorAt(i, w); this.bitIM.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); }
    S.add(this.bitIM);
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3(); this.p = new THREE.Vector3();
    this.emitAcc = new Float32Array(32);
    this.si = 0; this.pi = 0; this.bi = 0;
  }

  puff(x, y, z, size, life, vy, a, warm = 0) {
    const p = this.steam[this.si]; this.si = (this.si + 1) % this.steamN;
    p.on = true; p.x = x; p.y = y; p.z = z; p.vx = (R() - 0.5) * 0.08; p.vz = (R() - 0.5) * 0.08; p.vy = vy;
    p.age = 0; p.life = life; p.size = size; p.grow = size * 1.6; p.rot = R() * 6.28; p.vr = (R() - 0.5) * 0.8; p.a = a; p.warm = warm;
  }
  spark(x, y, z, vx, vy, vz, size, life, r, g, b) {
    const p = this.sparks[this.pi]; this.pi = (this.pi + 1) % this.sparkN;
    p.on = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.age = 0; p.life = life; p.size = size; p.r = r; p.g = g; p.b = b;
  }
  bit(x, y, z, vx, vy, vz, s, life, hex) {
    const p = this.bits[this.bi]; this.bi = (this.bi + 1) % this.bitN;
    p.on = true; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.age = 0; p.life = life; p.s = s;
    p.col.set(hex);
  }

  onEvent(e) {
    const t = e.type;
    if (t === 'lift') {
      this.puff(e.x, e.y, e.z, 0.05, 1.0, 0.2, 0.35, 0.5);
    } else if (t === 'liftBasket') {
      for (let i = 0; i < 4; i++) this.puff(e.x + (R() - 0.5) * 0.1, L.BOIL.waterY + 0.05, e.z + (R() - 0.5) * 0.1, 0.12, 1.4, 0.35, 0.55);
      for (let i = 0; i < 10; i++) this.bit(e.x + (R() - 0.5) * 0.15, L.BOIL.waterY + 0.02, e.z + (R() - 0.5) * 0.15, (R() - 0.5) * 0.6, 0.6 + R() * 0.8, (R() - 0.5) * 0.6, 0.008, 0.6, 0xdfe8f0);
    } else if (t === 'shake' || t === 'drain') {
      for (let i = 0; i < 6; i++) this.bit(e.x + (R() - 0.5) * 0.12, e.y - 0.12, e.z + (R() - 0.5) * 0.12, (R() - 0.5) * 0.4, -0.2 - R() * 0.5, (R() - 0.5) * 0.4, 0.007, 0.5, 0xdfe8f0);
      if (t === 'drain') this.puff(e.x, e.y, e.z, 0.1, 1.2, 0.3, 0.45);
    } else if (t === 'plop' || t === 'noodlesIn') {
      for (let i = 0; i < 8; i++) this.bit(e.x + (R() - 0.5) * 0.1, e.y + 0.06, e.z + (R() - 0.5) * 0.1, (R() - 0.5) * 0.7, 0.5 + R() * 0.6, (R() - 0.5) * 0.7, 0.009, 0.5, 0xe0a040);
      this.puff(e.x, e.y + 0.1, e.z, 0.1, 1.3, 0.3, 0.5);
    } else if (t === 'chop') {
      const col = e.a === 1 ? 0xc98a5e : 0x6fae3e;
      for (let i = 0; i < 5; i++) this.bit(e.x + (R() - 0.5) * 0.04, e.y + 0.02, e.z + (R() - 0.5) * 0.04, (R() - 0.5) * 0.6, 0.6 + R() * 0.5, (R() - 0.3) * 0.6, 0.007, 0.7, col);
    } else if (t === 'topping') {
      for (let i = 0; i < 6; i++) this.spark(e.x, e.y + 0.08, e.z, (R() - 0.5) * 0.6, 0.4 + R() * 0.5, (R() - 0.5) * 0.6, 0.03, 0.45, 1.4, 1.1, 0.6);
    } else if (t === 'serve') {
      const n = e.s === 'perfect' ? 22 : 10;
      for (let i = 0; i < n; i++) this.spark(e.x, e.y + 0.1, e.z + 0.1, (R() - 0.5) * 1.4, 0.6 + R() * 1.2, (R() - 0.5) * 0.8, 0.05 + R() * 0.03, 0.9, 1.8, 1.4, 0.6);
    } else if (t === 'relight') {
      const lx = -1.44 + e.x * 0.72;
      for (let i = 0; i < 16; i++) this.spark(lx, 2.33, -0.36, (R() - 0.5) * 1.2, (R() - 0.2) * 1.2, (R() - 0.5) * 0.6, 0.06, 0.9, 2.0, 1.2, 0.4);
    } else if (t === 'lanternOut') {
      for (let i = 0; i < 5; i++) this.puff(-1.44 + e.x * 0.72, 2.3, -0.36, 0.08, 2.0, 0.25, 0.5);
    } else if (t === 'dump') {
      for (let i = 0; i < 10; i++) this.bit(L.BUCKET.x + (R() - 0.5) * 0.1, L.WS + 0.05, L.BUCKET.z, (R() - 0.5) * 0.8, 0.6 + R() * 0.6, (R() - 0.5) * 0.8, 0.009, 0.5, 0xb07a3a);
    } else if (t === 'tea') {
      for (let i = 0; i < 3; i++) this.puff(e.x + 0.2, L.LEDGE_Y + 0.1, L.LEDGE_Z + 0.08, 0.05, 1.6, 0.18, 0.4);
    } else if (t === 'scoop') {
      for (let i = 0; i < 4; i++) this.bit(e.x + (R() - 0.5) * 0.2, e.y + 0.02, e.z + (R() - 0.5) * 0.2, (R() - 0.5) * 0.4, 0.4 + R() * 0.4, (R() - 0.5) * 0.4, 0.008, 0.4, e.a === 0 ? 0xe0a040 : 0x6b3a1f);
    }
  }

  tick(dt) {
    this.time += dt;
    const sim = this.sim;
    // continuous steam: the big boiling pot always, broth pots by heat, full bowls gently
    let ei = 0;
    const emit = (rate, fn) => { const k = ei++; this.emitAcc[k] += rate * dt; while (this.emitAcc[k] >= 1) { this.emitAcc[k] -= 1; fn(); } };
    const ph = this.view.phone ? 0.65 : 1;
    emit(9 * ph, () => this.puff(L.BOIL.x + (R() - 0.5) * L.BOIL.r * 1.4, L.BOIL.waterY + 0.04, L.BOIL.z + (R() - 0.5) * L.BOIL.r * 1.2, 0.1 + R() * 0.06, 2.4 + R(), 0.28 + R() * 0.15, 0.32, 0.3));
    for (const p of sim.pots) emit((1 + 5 * p.heat) * ph, () => this.puff(p.x + (R() - 0.5) * p.r, L.POT_LIQUID + 0.03, p.z + (R() - 0.5) * p.r, 0.08 + R() * 0.05, 2.0 + R(), 0.2 + 0.15 * p.heat, 0.18 + 0.18 * p.heat, 0.6));
    for (const b of sim.bowls) {
      if (!b.active || b.fill < 0.2 || b.heat < 0.2) { ei++; continue; }
      emit(1.6 * b.heat * ph, () => this.puff(b.x + (R() - 0.5) * 0.15, b.y + 0.15, b.z + (R() - 0.5) * 0.15, 0.06 + R() * 0.03, 1.6 + R() * 0.6, 0.16, 0.22 * b.heat, 0.7));
    }
    const h = sim.hand;
    if (h.kind === 'basket') { const bk = sim.baskets[h.ref]; if (bk) emit(4, () => this.puff(bk.x, bk.y - 0.1, bk.z, 0.07, 1.2, 0.2, 0.3)); }
    else ei++;
    // integrate
    const wind = this.view.world ? this.view.world.wind : 0;
    for (const p of this.steam) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; continue; }
      p.vy *= Math.exp(-0.25 * dt);
      p.vx += (Math.sin(p.y * 7 + this.time) * 0.05 + wind * 0.03) * dt; p.vz += (Math.cos(p.y * 5 + this.time * 0.7) * 0.04 - 0.02) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.vr * dt;
    }
    for (const p of this.sparks) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; continue; }
      p.vy -= 2.2 * dt; p.vx *= Math.exp(-2 * dt); p.vz *= Math.exp(-2 * dt);
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    for (const p of this.bits) {
      if (!p.on) continue;
      p.age += dt;
      if (p.age >= p.life) { p.on = false; continue; }
      p.vy -= 9 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const onCounter = p.x > L.COUNTER.x0 && p.x < L.COUNTER.x1 && p.z > L.COUNTER.z0 && p.z < L.COUNTER.z1;
      const floor = onCounter ? L.WS + 0.005 : 0.01;
      if (p.y < floor) { p.y = floor; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
    }
  }

  sync() {
    const SB = this.steamB;
    let n = 0;
    for (const p of this.steam) {
      if (!p.on) continue;
      const k = p.age / p.life;
      const fade = Math.min(1, k * 5) * (1 - k) * (1 - k);
      const o4 = n * 4;
      SB.a[o4] = p.x; SB.a[o4 + 1] = p.y; SB.a[o4 + 2] = p.z; SB.a[o4 + 3] = p.size + p.grow * k;
      // lantern-warm near the bottom, cooler as it rises into the night
      const w = p.warm * (1 - k * 0.6);
      SB.b[o4] = 0.95 + 0.15 * w; SB.b[o4 + 1] = 0.85 + 0.05 * w; SB.b[o4 + 2] = 0.78 - 0.1 * w; SB.b[o4 + 3] = fade * p.a;
      SB.c[n] = p.rot;
      n++;
    }
    SB.commit(n);
    const KB = this.sparkB;
    n = 0;
    for (const p of this.sparks) {
      if (!p.on) continue;
      const k = p.age / p.life;
      const o4 = n * 4;
      KB.a[o4] = p.x; KB.a[o4 + 1] = p.y; KB.a[o4 + 2] = p.z; KB.a[o4 + 3] = p.size * (1 - k * 0.5);
      const tw = 0.7 + 0.3 * Math.sin(p.age * 40 + n);
      KB.b[o4] = p.r * tw; KB.b[o4 + 1] = p.g * tw; KB.b[o4 + 2] = p.b * tw; KB.b[o4 + 3] = 1 - k;
      KB.c[n] = p.age * 3;
      n++;
    }
    KB.commit(n);
    const M = this.m;
    let bn = 0;
    for (let i = 0; i < this.bitN; i++) {
      const p = this.bits[i];
      if (!p.on) continue;
      const s = p.s * (1 - p.age / p.life * 0.6);
      M.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
      this.bitIM.setMatrixAt(bn, M);
      this.bitIM.setColorAt(bn, p.col);
      bn++;
    }
    this.bitIM.count = bn;
    this.bitIM.instanceMatrix.needsUpdate = true;
    if (this.bitIM.instanceColor) this.bitIM.instanceColor.needsUpdate = true;
    void clamp;
  }
}
