// Draws every machine part (attached or torn off) with one instanced mesh per part model.
// Per instance params: x hit flash, y glow (telegraphs and eyes), z heat, w damage.

import * as THREE from 'three';
import { buildModels } from './models.js';
import { MESH_NAMES, TYPES } from '../sim/enemies.js';

const CAP = { shell: 60, cshell: 16, mag: 6, tickLegA: 110, tickLegB: 110, hornetArm: 60, hornetRotor: 60, welderLegA: 30, welderLegB: 30, welderArm: 30, smelterLegA: 24, smelterLegB: 24, lancerLegA: 24, lancerLegB: 24, heartShell: 6, heartVent: 6, heartCable: 3, heartStream: 2 };

export class Machines {
  constructor(view, kitMat) {
    this.view = view; this.kitMat = kitMat;
    this.meshes = {}; this.counts = {};
    this.m = new THREE.Matrix4(); this.p = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3();
  }

  build() {
    const models = buildModels();
    this.models = models;
    const names = [...MESH_NAMES, 'pickCool', 'pickAmmo', 'shell', 'cshell', 'mag'];
    for (const name of names) {
      const geo = models[name];
      if (!geo) { console.warn('missing model', name); continue; }
      const cap = CAP[name] || 40;
      const im = new THREE.InstancedMesh(geo, this.kitMat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const params = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      params.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iParams', params);
      im.frustumCulled = false; im.count = 0; im.name = name;
      im.userData.params = params; im.userData.cap = cap;
      this.meshes[name] = im;
      this.view.scene.add(im);
    }
    // blob shadows under machines
    const sg = new THREE.PlaneGeometry(1, 1); sg.rotateX(-Math.PI / 2);
    const sm = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`
        attribute float aShade; varying vec2 vUv; varying float vS;
        void main() { vUv = uv; vS = aShade; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv; varying float vS;
        void main() { float d = length(vUv - 0.5) * 2.0; float a = smoothstep(1.0, 0.2, d) * vS; gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.65); }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.shadows = new THREE.InstancedMesh(sg, sm, 80);
    this.shadowShade = new THREE.InstancedBufferAttribute(new Float32Array(80), 1);
    sg.setAttribute('aShade', this.shadowShade);
    this.shadows.frustumCulled = false; this.shadows.count = 0; this.shadows.renderOrder = 2;
    this.view.scene.add(this.shadows);
  }

  begin() { for (const k in this.meshes) this.counts[k] = 0; this.nShadow = 0; }

  push(name, px, py, pz, qx, qy, qz, qw, sx, sy, sz, f, g, h, d) {
    const im = this.meshes[name];
    if (!im) return;
    const i = this.counts[name];
    if (i >= im.userData.cap) return;
    this.counts[name] = i + 1;
    this.p.set(px, py, pz); this.q.set(qx, qy, qz, qw); this.s.set(sx, sy, sz);
    this.m.compose(this.p, this.q, this.s);
    im.setMatrixAt(i, this.m);
    const a = im.userData.params.array, o = i * 4;
    a[o] = f; a[o + 1] = g; a[o + 2] = h; a[o + 3] = d;
  }

  shadow(x, y, z, r, shade) {
    if (this.nShadow >= 80) return;
    const i = this.nShadow++;
    this.p.set(x, y + 0.03, z); this.q.identity(); this.s.set(r * 2, 1, r * 2);
    this.m.compose(this.p, this.q, this.s);
    this.shadows.setMatrixAt(i, this.m);
    this.shadowShade.array[i] = shade;
  }

  // write all live machines
  draw(game, time) {
    const world = game.world;
    for (const e of game.enemies.list) {
      const T = e.T;
      const dmg = 1 - Math.max(0, e.hp) / e.maxHp;
      const glow = e.glow || 0;
      for (let i = 0; i < e.n; i++) {
        if (!e.attached[i]) continue;
        const pd = T.parts[i];
        const o3 = i * 3, o4 = i * 4;
        let sx = e.pscl[o3], sy = e.pscl[o3 + 1], sz = e.pscl[o3 + 2];
        if (sy <= 0.0011 && T.boss && pd.mesh === 'heartStream') continue;
        let g = glow;
        if (T.boss) g = pd.group.startsWith('vent') ? 0.6 + 0.4 * Math.sin(time * 6 + i) : e.shielded ? 0.3 : 0.9 + 0.1 * Math.sin(time * 12);
        const heat = T.boss && pd.mesh === 'heartCore' ? 1 : 0;
        this.push(pd.mesh, e.pp[o3], e.pp[o3 + 1], e.pp[o3 + 2], e.pq[o4], e.pq[o4 + 1], e.pq[o4 + 2], e.pq[o4 + 3], sx, sy, sz, e.flash[i], g, heat, dmg * 0.8);
      }
      if (!T.boss) {
        const gy = world.groundAt(e.x, e.z, e.y + 0.3);
        const hgt = Math.max(0, e.y - gy);
        const shade = T.flyer ? Math.max(0, 1 - hgt / 9) * 0.8 : 1;
        if (shade > 0.02) this.shadow(e.x, gy, e.z, e.r * (T.flyer ? 1.2 : 1.5) + hgt * 0.05, shade);
      }
    }
    // pickups: bob and spin
    for (const p of game.pickups.pool) {
      if (!p.on) continue;
      const a = time * 2.5 + p.id;
      const bob = Math.sin(time * 3 + p.id) * 0.08;
      this.q.setFromAxisAngle(this.p.set(0, 1, 0), a);
      const qx = this.q.x, qy = this.q.y, qz = this.q.z, qw = this.q.w;
      const blink = p.t > 17 ? (Math.sin(p.t * 20) > 0 ? 1 : 0) : 1;
      if (!blink) continue;
      this.push(p.kind === 'cool' ? 'pickCool' : 'pickAmmo', p.x, p.y + bob, p.z, qx, qy, qz, qw, 1.3, 1.3, 1.3, 0, 1.2, 0, 0);
    }
  }

  end() {
    for (const k in this.meshes) {
      const im = this.meshes[k], n = this.counts[k];
      im.count = n; im.visible = n > 0;
      if (n > 0) { im.instanceMatrix.needsUpdate = true; im.userData.params.needsUpdate = true; }
    }
    this.shadows.count = this.nShadow; this.shadows.visible = this.nShadow > 0;
    if (this.nShadow) { this.shadows.instanceMatrix.needsUpdate = true; this.shadowShade.needsUpdate = true; }
  }
}
