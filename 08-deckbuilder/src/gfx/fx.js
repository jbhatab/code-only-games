// Particles: glass shards with lead edges that bounce and settle, and additive glows, sparks and rings.
// Both are single instanced draws with fixed pools; nothing is allocated per frame.

import * as THREE from 'three';
import { shardMaterial, glowMaterial } from './shaders.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();

export class Shards {
  constructor(max = 360) {
    this.max = max;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.4, 0, 0.55, -0.25, 0, -0.05, 0.6, 0], 3));
    g.setAttribute('bary', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    g.setAttribute('iCol', this.col);
    this.mesh = new THREE.InstancedMesh(g, shardMaterial(), max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.p = [];
    for (let i = 0; i < max; i++) this.p.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, rot: 0, vr: 0, tilt: 0, vt: 0, s: 1, sx: 1, r: 1, g: 1, b: 1, life: 0, age: 0, ground: 0, rest: false });
    this.next = 0;
  }
  spawn(x, y, vx, vy, size, color, ground, life = 2.4) {
    const p = this.p[this.next];
    this.next = (this.next + 1) % this.max;
    p.on = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.rot = Math.random() * 6.28; p.vr = (Math.random() - 0.5) * 16;
    p.tilt = Math.random() * 6.28; p.vt = (Math.random() - 0.5) * 12;
    p.s = size; p.sx = 0.6 + Math.random() * 0.8;
    p.r = color[0]; p.g = color[1]; p.b = color[2];
    p.life = life + Math.random() * 0.8; p.age = 0; p.ground = ground; p.rest = false;
  }
  update(dt) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (!p.on) continue;
      p.age += dt;
      if (p.age > p.life) { p.on = false; continue; }
      if (!p.rest) {
        p.vy += 1500 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.rot += p.vr * dt; p.tilt += p.vt * dt;
        if (p.y > p.ground && p.vy > 0) {
          p.y = p.ground;
          p.vy *= -0.32; p.vx *= 0.55; p.vr *= 0.5; p.vt *= 0.4;
          if (Math.abs(p.vy) < 60) { p.rest = true; p.vy = 0; p.tilt = 1.25; }
        }
      }
      const fade = Math.min(1, (p.life - p.age) / 0.5);
      _p.set(p.x, -p.y, 2);
      _e.set(p.rest ? 1.2 : Math.sin(p.tilt) * 1.2, Math.cos(p.tilt * 0.7) * 0.6, p.rot);
      _q.setFromEuler(_e);
      _s.set(p.s * p.sx * fade, p.s * fade, 1);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(n, _m);
      const sh = p.rest ? 0.7 : 0.85 + 0.35 * Math.abs(Math.sin(p.tilt));
      this.col.setXYZW(n, p.r * sh, p.g * sh, p.b * sh, 0.95);
      n++;
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.col.needsUpdate = true; }
  }
  clear() { for (const p of this.p) p.on = false; }
}

export class Glows {
  constructor(max = 420) {
    this.max = max;
    const g = new THREE.PlaneGeometry(1, 1);
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.kind = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    g.setAttribute('iCol', this.col);
    g.setAttribute('iKind', this.kind);
    this.mesh = new THREE.InstancedMesh(g, glowMaterial(), max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.p = [];
    for (let i = 0; i < max; i++) this.p.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, s: 1, gs: 0, w: 1, rot: 0, vr: 0, r: 1, g: 1, b: 1, a: 1, life: 1, age: 0, kind: 0, grav: 0, drag: 0, delay: 0 });
    this.next = 0;
  }
  spawn(o) {
    const p = this.p[this.next];
    this.next = (this.next + 1) % this.max;
    p.on = true; p.x = o.x; p.y = o.y; p.vx = o.vx || 0; p.vy = o.vy || 0;
    p.s = o.s || 20; p.gs = o.gs || 0; p.w = o.w || 1; p.rot = o.rot || 0; p.vr = o.vr || 0;
    const c = o.c || [1, 1, 1];
    p.r = c[0]; p.g = c[1]; p.b = c[2]; p.a = o.a === undefined ? 1 : o.a;
    p.life = o.life || 0.6; p.age = 0; p.kind = o.kind || 0; p.grav = o.grav || 0; p.drag = o.drag || 0; p.delay = o.delay || 0;
    return p;
  }
  update(dt) {
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (!p.on) continue;
      if (p.delay > 0) { p.delay -= dt; continue; }
      p.age += dt;
      if (p.age > p.life) { p.on = false; continue; }
      p.vy += p.grav * dt;
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      const t = p.age / p.life;
      const s = p.s + p.gs * p.age;
      const fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      _p.set(p.x, -p.y, 3);
      _e.set(0, 0, p.rot);
      _q.setFromEuler(_e);
      _s.set(s * p.w, s, 1);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(n, _m);
      this.col.setXYZW(n, p.r, p.g, p.b, p.a * Math.max(0, fade));
      this.kind.setX(n, p.kind);
      n++;
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.col.needsUpdate = true; this.kind.needsUpdate = true; }
  }
  clear() { for (const p of this.p) p.on = false; }
}

export function hexRgb(hex) {
  _c.set(hex);
  return [_c.r, _c.g, _c.b];
}
