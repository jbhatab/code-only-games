// The view: renderer, cameras, the scene graph and the per frame draw. Reads the simulation, never writes it.

import * as THREE from 'three';
import { U } from './shaderlib.js';
import { makeTextures } from './textures.js';
import { kitMaterial } from './kit.js';
import { ArenaView } from './arena.js';
import { Sky } from './sky.js';
import { Machines } from './machines.js';
import { Fx } from './fx.js';
import { Viewmodel } from './viewmodel.js';
import { Post } from './post.js';
import { clamp, damp } from '../core/util.js';
import { HALF, WALL_H } from '../sim/world.js';

export class View {
  constructor(game, canvas, opts) {
    this.game = game; this.canvas = canvas; this.opts = opts;
    this.touch = !!opts.touch; this.test = !!opts.test;
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, alpha: false });
    r.info.autoReset = false;
    r.autoClear = false;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    this.renderer = r;
    this.maxDpr = this.touch ? 1.5 : 2;
    this.scale = 1; this.stats = { calls: 0, triangles: 0 };
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0c1622, 0.014);
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.07, 1500);
    this.vmCam = new THREE.PerspectiveCamera(55, 1, 0.01, 4);
    this.vmCam.layers.set(1);
    this.scene.add(this.camera); this.scene.add(this.vmCam);
    this.ft = 1 / 60; this.slowT = 0; this.fastT = 0; this.lastScaleChange = 0;
    this.cam = { roll: 0, fovKick: 0, dip: 0, dipV: 0, shakeX: 0, shakeY: 0, tilt: 0, eyeY: 0 };
    this.aimY = 0.5;
    this.time = 0;
    this.tmpV = new THREE.Vector3();
  }

  async build(progress) {
    const r = this.renderer;
    this.T = makeTextures(r, this.touch ? 0 : 1);
    progress(0.25);
    this.kitMat = kitMaterial(this.T, { key: 'world' });
    // hemisphere fill: cold from above, warm bounce from below
    const hemi = new THREE.HemisphereLight(0x46689a, 0x2a1408, 0.85);
    hemi.layers.enableAll();
    this.scene.add(hemi);
    this.arena = new ArenaView(this, this.game.world, this.T, this.kitMat);
    this.arena.build();
    progress(0.45);
    this.sky = new Sky(this);
    this.sky.build(this.kitMat);
    progress(0.6);
    this.machines = new Machines(this, this.kitMat);
    this.machines.build();
    this.fx = new Fx(this);
    this.fx.build();
    this.vm = new Viewmodel(this, this.T);
    this.vm.build(this.vmCam);
    this.vm.mainCam = this.camera;
    this.fx.vm = this.vm;
    this.game.listeners.push(this.fx);
    this.game.listeners.push(this.vm);
    progress(0.75);
    this.post = new Post(r, { touch: this.touch, samples: this.touch ? 0 : 4 });
    if (this.touch) this.post.u.uBloom.value = 0.5;
    this.resize();
    // reflections: a cube map of the hall, box projected in the shaders
    this.buildEnv();
    progress(1);
  }

  buildEnv() {
    const r = this.renderer;
    const crt = new THREE.WebGLCubeRenderTarget(this.touch ? 128 : 256, { type: THREE.HalfFloatType, generateMipmaps: false });
    const cc = new THREE.CubeCamera(0.1, 1000, crt);
    cc.position.copy(U.uCubePos.value);
    this.scene.add(cc);
    const vmv = this.vm.root.visible; this.vm.root.visible = false;
    const fxs = [this.fx.shaft, this.fx.dust];
    this.scene.environment = null;
    cc.update(r, this.scene);
    const pm = new THREE.PMREMGenerator(r);
    const env = pm.fromCubemap(crt.texture);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.9;
    pm.dispose(); crt.dispose();
    this.scene.remove(cc);
    this.vm.root.visible = vmv;
  }

  async warmup() {
    // draw every material once so shaders are compiled before play
    const g = this.game;
    const r = this.renderer;
    try { if (r.compileAsync) await r.compileAsync(this.scene, this.camera); } catch (e) { /* fine */ }
    // show one of each machine for a frame, all guns, and every particle kind
    this.machines.begin();
    for (const k in this.machines.meshes) this.machines.push(k, 0, -30, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0);
    this.machines.end();
    for (let i = 0; i < 8; i++) this.fx.spawn(i, 0, -30, 0, 0, 0, 0, 0.01, 1, 1, 1, 1, 1, 1);
    this.fx.beam(0, -30, 0, 1, -30, 0, 0.1, 0.1, 1, 1, 1, 1, 0.01, 0, 0);
    this.fx.decal(0, -30, 0, 0, 1, 0, 1, 1, null);
    for (const L of this.fx.lights) { L.l.intensity = 0.0001; }
    for (let w = 0; w < 3; w++) { for (let i = 0; i < 3; i++) this.vm.guns[i].group.visible = true; }
    this.vm.flash.visible = true;
    this.renderFrame(true);
    this.vm.flash.visible = false;
    this.fx.n = 0; for (const b of this.fx.beams) b.on = false; for (const d of this.fx.decals) if (d) d.on = false;
    this.renderFrame(true);
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.cssW = w; this.cssH = h; this.dpr = dpr;
    const aspect = w / h;
    this.portrait = aspect < 0.85;
    // aim point sits above the thumbs on touch portrait screens
    this.aimY = this.touch && this.portrait ? 0.42 : 0.5;
    document.documentElement.style.setProperty('--aimY', (this.aimY * 100).toFixed(1) + '%');
    document.body.classList.toggle('portrait', this.portrait);
    document.body.classList.toggle('landscape', !this.portrait);
    this.applyScale();
    if (this.vm) this.vm.setLayout(aspect);
  }

  applyScale() {
    const bw = Math.max(2, Math.round(this.cssW * this.dpr * this.scale)), bh = Math.max(2, Math.round(this.cssH * this.dpr * this.scale));
    if (this.post && (bw !== this.bw || bh !== this.bh)) { this.post.setSize(bw, bh); this.bw = bw; this.bh = bh; }
  }

  // live mode: adapt the render scale to the frame time
  frameTime(dt) {
    if (this.test) return;
    this.ft = this.ft * 0.95 + dt * 0.05;
    this.lastScaleChange += dt;
    if (this.lastScaleChange < 1.0) return;
    if (this.ft > 1 / 50 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.1); this.applyScale(); this.lastScaleChange = 0; }
    else if (this.ft < 1 / 58 && this.scale < 1 && this.lastScaleChange > 3) { this.scale = Math.min(1, this.scale + 0.05); this.applyScale(); this.lastScaleChange = 0; }
  }

  updateCamera() {
    const g = this.game, p = g.player, cam = this.camera, C = this.cam, ar = g.arsenal;
    const aspect = this.cssW / this.cssH;
    if (g.phase === 'title') {
      // a slow drift through the hall
      const t = this.time * 0.05;
      const r = 13.5;
      cam.position.set(Math.sin(t) * r, 3.2 + Math.sin(t * 1.7) * 0.6, Math.cos(t) * r * 0.75 + 4);
      cam.lookAt(Math.sin(t + 1.4) * 3, 6.5, -12);
      cam.fov = this.portrait ? 82 : 62;
    } else {
      const dt = 1 / 60;
      // landing dip spring, slide roll, strafe lean
      if (p.landed) C.dipV -= Math.min(3, p.landV * 0.18);
      C.dipV += (-C.dip * 160 - C.dipV * 18) * dt; C.dip += C.dipV * dt;
      const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
      const side = (p.vx * rx + p.vz * rz);
      C.tilt = damp(C.tilt, (p.sliding ? 0.06 : 0) - side * 0.0035, 10, dt);
      C.fovKick = damp(C.fovKick, p.dashT > 0 ? 9 : p.sliding ? 5 : 0, p.dashT > 0 ? 20 : 6, dt);
      const shake = (this.fx.camShake + g.shake * 0.6);
      g.shake = Math.max(0, g.shake - dt * 2.5);
      const st = this.time * 47;
      C.shakeX = Math.sin(st) * Math.sin(st * 0.37) * shake * 0.02;
      C.shakeY = Math.cos(st * 1.13) * Math.sin(st * 0.29) * shake * 0.02;
      const bob = p.grounded && !p.sliding ? Math.abs(Math.sin(this.vm.bobT)) * 0.035 * Math.min(1, p.speedH / 9) : 0;
      cam.position.set(p.x, p.y + p.eye + C.dip * 0.1 - bob, p.z);
      const pitch = p.pitch + ar.punchP * 0.02 + C.shakeY;
      const yaw = p.yaw + ar.punchY * 0.02 + C.shakeX;
      cam.rotation.set(pitch, yaw, C.tilt + C.shakeX * 0.5, 'YXZ');
      const base = this.portrait ? 84 : clamp(2 * Math.atan(Math.tan(52 * Math.PI / 180) / aspect) * 180 / Math.PI, 58, 80);
      cam.fov = base + C.fovKick;
      if (!p.alive) { cam.position.y = p.y + 0.6; cam.rotation.z = 0.5; }
    }
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    this.shiftAim(cam);
    // view model camera rides along
    this.vmCam.position.copy(cam.position);
    this.vmCam.quaternion.copy(cam.quaternion);
    this.vmCam.aspect = aspect;
    this.vmCam.fov = this.vmFov || (this.portrait ? 74 : 50);
    this.vmCam.updateProjectionMatrix();
    this.shiftAim(this.vmCam);
  }

  shiftAim(cam) {
    if (this.aimY === 0.5) return;
    const ndc = 1 - 2 * this.aimY;
    cam.projectionMatrix.elements[9] = -ndc;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  render() { this.renderFrame(false); }

  renderFrame(warm) {
    const g = this.game, r = this.renderer;
    this.time = g.time;
    U.uTime.value = g.time;
    U.uFanRot.value = g.time * 0.9;
    this.updateCamera();
    // world state into uniforms
    this.arena.update(g.time);
    const pud = U.uPud.value;
    const pl = g.world.puddles;
    for (let i = 0; i < 8; i++) {
      const p = pl[pl.length - 1 - i];
      if (p) pud[i].set(p.x, p.y, p.z, Math.min(1, p.t / 1.2) * (p.r / 1.7)); else pud[i].set(0, -50, 0, 0);
    }
    const b = g.bossCtl;
    if (g.boss && g.boss.alive) {
      for (let a = 0; a < 2; a++) {
        const L = b.ladle[a];
        U.uStream.value[a].set(L[0], L[2], L[1], b.pourAmt[a]);
        U.uStreamY.value[a] = L[1] - b.streamLen[a];
      }
      const e = g.boss;
      U.uBossGlow.value.set(e.x, e.y - 0.5, e.z, e.shielded ? 25 : 70);
    } else { U.uStream.value[0].w = 0; U.uStream.value[1].w = 0; U.uBossGlow.value.w = 0; }
    // drawables
    this.machines.begin();
    this.machines.draw(g, this.time);
    this.fx.draw(g, this.camera.position, this.machines);
    this.machines.end();
    this.vm.root.visible = g.phase === 'play' && g.player.alive;
    if (this.vm.root.visible) { this.vm.apply(g, this.vmCam); this.vm.frameFx(this.fx, g); }
    // post uniforms
    const P = this.post.u, p = g.player;
    P.uTime.value = g.time;
    P.uHeat.value = g.phase === 'play' ? clamp((p.temp - 55) / 45, 0, 1) : 0;
    P.uHurt.value = Math.max(0, 1 - p.hurtT * 3) * (g.phase === 'play' ? 1 : 0);
    P.uChroma.value = P.uHurt.value * 0.6 + (p.dashT > 0 ? 0.4 : 0);
    P.uSpeed.value = p.dashT > 0 ? 1 : 0;
    P.uAim.value.set(0.5, 1 - this.aimY);
    P.uCold.value = Math.max(0, (this.pickT || 0));
    this.pickT = Math.max(0, (this.pickT || 0) - 0.03);
    P.uFlash.value = this.flashT || 0;
    this.flashT = Math.max(0, (this.flashT || 0) - 0.05);
    // draw
    r.info.reset();
    r.setRenderTarget(this.post.rtScene);
    r.setClearColor(0x02040a, 1);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    if (this.vm.root.visible || warm) {
      r.clearDepth();
      r.render(this.scene, this.vmCam);
    }
    this.post.finish();
    this.stats.calls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
  }
}
