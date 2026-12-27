// The view: renderer, cameras, the scene graph and the per frame draw. Reads the simulation, never writes it.
//
// A frame on the best tier: shadow maps (pit paraboloid, shaft, window) -> world prepass (normals + depth) -> GTAO ->
// the world into an HDR MSAA target -> effects -> the guns and gloves (squeezed into the front of the same depth buffer
// so they never clip into walls) -> bloom, tone map and grade. Phones keep the shadows at lower resolution and skip
// the prepass and AO.

import * as THREE from 'three';
import { U } from './shaderlib.js';
import { makeTextures } from './textures.js';
import { kitMaterial } from './kit.js';
import { ArenaView } from './arena.js';
import { Sky } from './sky.js';
import { Machines } from './machines.js';
import { loadMachineParts, unpackParts } from './models.js';
import { PARTS as HPARTS, GEO as HGEO } from './gen/hall.js';
import { Fx } from './fx.js';
import { Viewmodel, loadParts } from './viewmodel.js';
import { Post } from './post.js';
import { Shadows } from './shadows.js';
import { Prepass, SSAO } from './ssao.js';
import { Volumetric } from './volumetric.js';
import { clamp, damp } from '../core/util.js';
import { HALF, WALL_H } from '../sim/world.js';

// render layers
export const L_WORLD = 0, L_VM = 1, L_FX = 2, L_PRIME = 3, L_SKY = 4, L_WORLD_T = 5;

function setLayer(o, l) { o.traverse((c) => c.layers.set(l)); }

export class View {
  constructor(game, canvas, opts) {
    this.game = game; this.canvas = canvas; this.opts = opts;
    this.touch = !!opts.touch; this.test = !!opts.test;
    const q = (/[?&]q=(\w+)/.exec(location.search) || [])[1];
    this.tier = q === 'phone' || q === 'ultra' ? q : this.touch ? 'phone' : 'ultra';
    this.ultra = this.tier === 'ultra';
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, alpha: false });
    r.info.autoReset = false;
    r.autoClear = false;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    this.renderer = r;
    // a software rasteriser (no GPU): same tier and same draws, smaller maps and pixels so it still runs
    let gpu = '';
    try { const gl = r.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); gpu = e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e) { /* unknown */ }
    this.soft = /swiftshader|llvmpipe|software|softpipe/i.test(gpu);
    this.maxDpr = this.soft ? 1 : this.touch ? 1.5 : 2;
    this.scale = 1; this.stats = { calls: 0, triangles: 0 };
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0c1622, 0.008);
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.07, 1500);
    this.vmCam = new THREE.PerspectiveCamera(55, 1, 0.01, 4);
    this.vmCam.layers.set(L_VM);
    this.scene.add(this.camera); this.scene.add(this.vmCam);
    this.ft = 1 / 60; this.slowT = 0; this.fastT = 0; this.lastScaleChange = 0;
    this.cam = { roll: 0, fovKick: 0, dip: 0, dipV: 0, shakeX: 0, shakeY: 0, tilt: 0, eyeY: 0 };
    this.aimY = 0.5;
    this.time = 0;
    this.tmpV = new THREE.Vector3();
  }

  async build(progress) {
    const r = this.renderer;
    this.T = makeTextures(r, this.touch || this.soft ? 0 : 1);
    progress(0.25);
    this.kitMat = kitMaterial(this.T, { key: 'world', detail: this.ultra, detailAmp: 0.15, opScale: 0.1, ambient: 0.7 });
    // the machines: the same shader, but their cast housings are all broad fillets (only tight radii count as worn
    // edges) and their paint is a working machine's, faded, sooted and dusty
    this.machMat = kitMaterial(this.T, { key: 'world', detail: this.ultra, detailAmp: 0.15, opScale: 0.1, ambient: 0.7, curvK: 0.008, mach: true });
    // a faint sky fill: cold from above, warm bounce from below
    const hemi = new THREE.HemisphereLight(0x3a5a8a, 0x2a1408, 0.35);
    hemi.layers.enableAll();
    this.scene.add(hemi);
    this.hemi = hemi; this.U = U;
    // the hall's steel (blender/hall.py) on the top tier only
    const hall = this.ultra && typeof DecompressionStream !== 'undefined' ? await unpackParts(HPARTS, HGEO) : null;
    this.arena = new ArenaView(this, this.game.world, this.T, this.kitMat, hall);
    this.arena.build();
    progress(0.45);
    this.sky = new Sky(this);
    this.sky.build(this.kitMat);
    progress(0.6);
    if (this.ultra) await loadMachineParts();
    this.machines = new Machines(this, this.machMat);
    const at = this.arena.signAtlas;
    for (const m of [this.kitMat, this.machMat]) { m.userData.uniforms.tSign.value = at.texture; m.userData.uniforms.uStRect.value.set(...at.serial.rect); }
    this.machines.build(at);
    this.fx = new Fx(this);
    this.fx.build();
    await loadParts();
    this.vm = new Viewmodel(this, this.T);
    this.vm.build(this.vmCam);
    this.vm.mainCam = this.camera;
    this.fx.vm = this.vm;
    this.game.listeners.push(this.fx);
    this.game.listeners.push(this.vm);
    progress(0.75);
    // layers: what the prepass sees (opaque world) and what it does not
    setLayer(this.sky.group, L_SKY);
    this.arena.mGlass.layers.set(L_WORLD_T);
    if (this.arena.mHall) for (const m of this.arena.mHall.parts) m.layers.set(L_WORLD_T);
    for (const m of this.arena.openDecks || []) m.layers.set(L_WORLD_T);
    this.arena.mDecal.layers.set(L_WORLD_T);
    this.machines.shadows.layers.set(L_WORLD_T);
    for (const b of this.fx.batches) b.mesh.layers.set(L_FX);
    this.fx.beamMesh.layers.set(L_FX);
    this.fx.decalMesh.layers.set(L_WORLD_T);
    this.fx.dust.layers.set(L_FX);
    this.fx.shaft.layers.set(L_FX);
    this.fx.winVol.layers.set(L_FX);
    for (const L of this.fx.lights) L.l.layers.enableAll();
    // depth priming: the hall's opaque surfaces first write depth only, so the expensive lighting runs once per pixel
    const prime = new THREE.MeshBasicMaterial({ colorWrite: false });
    prime.onBeforeCompile = (sh) => { sh.vertexShader = 'invariant gl_Position;\n' + sh.vertexShader; };
    const prim = [];
    // (the large surfaces only: the kit's small props cover too little to pay for a second draw)
    this.arena.group.traverse((o) => { if (o.isMesh && o.material.isMeshStandardMaterial && !o.material.transparent && o.layers.mask === 1 && o.name !== 'kit') prim.push(o); });
    for (const o of prim) {
      const p = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, prime, o.instanceMatrix.count) : new THREE.Mesh(o.geometry, prime);
      if (o.isInstancedMesh) { p.instanceMatrix = o.instanceMatrix; p.count = o.count; p.onBeforeRender = () => { p.count = o.count; }; }
      p.renderOrder = -50; p.frustumCulled = o.frustumCulled; p.layers.set(L_PRIME);
      o.add(p);
    }

    this.post = new Post(r, { touch: this.touch, samples: this.ultra ? 4 : 0 });
    if (this.ultra) {
      this.pre = new Prepass(r, { vmProj: U.uVmProj });
      this.ssao = new SSAO(r, {});
      this.vol = new Volumetric(r, { steps: this.soft ? 8 : 22 });
      // the volumetric pass draws the shaft and window light itself
      this.fx.shaft.visible = false; this.fx.winVol.visible = false;
    }
    // shadow casters: the static hall (tessellated), the movers, every machine part
    const sm = this.soft ? 0.25 : 1;
    this.shadows = new Shadows(this, this.ultra ? { pitSize: 2048 * sm, fanSize: 1024 * sm, winSize: 1024 * sm, topSize: 1024 * sm } : { pitSize: 1024 * sm, fanSize: 1024 * sm, winSize: 0, topSize: 1024 * sm });
    this.shadows.addStatic(this.arena.casterGeo, this.ultra ? 1.4 : 2.5);
    for (const [m, len] of this.arena.liveCasters) this.shadows.addLive(m, null, len ? len * (this.ultra ? 1 : 1.6) : 0);
    // on phones the machines only shadow the slag's light (the shaft and lamp maps keep the hall alone)
    // (small parts, eyes, casings and pickups do not shadow: they cost a draw per map for a few pixels)
    for (const k in this.machines.meshes) if (k !== 'heartStream' && !/Eye|Gun|shell|mag|pick|Foot/.test(k)) this.shadows.addLive(this.machines.meshes[k], this.machines.models.proxy[k] || null, 0, !this.ultra);
    this.resize();
    this.shadows.render(r);
    // reflections: a cube map of the hall, box projected in the shaders
    this.buildEnv();
    progress(1);
  }

  buildEnv() {
    const r = this.renderer;
    const crt = new THREE.WebGLCubeRenderTarget(this.touch || this.soft ? 128 : 256, { type: THREE.HalfFloatType, generateMipmaps: false });
    const cc = new THREE.CubeCamera(0.1, 1000, crt);
    for (const c of cc.children) { c.layers.enable(L_SKY); c.layers.enable(L_WORLD_T); }
    cc.position.copy(U.uCubePos.value);
    this.scene.add(cc);
    const vmv = this.vm.root.visible; this.vm.root.visible = false;
    const ao = U.uAOOn.value; U.uAOOn.value = 0; U.uEmisScale.value = 0.3;
    this.scene.environment = null;
    cc.update(r, this.scene);
    const pm = new THREE.PMREMGenerator(r);
    const env = pm.fromCubemap(crt.texture);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 1.0;
    pm.dispose();
    // (the sharp cube stays for the sight's glass, which mirrors the hall like a window)
    if (this.envCube) this.envCube.dispose();
    this.envCube = crt;
    this.vm.lensU.tEnv.value = crt.texture; this.vm.lensU.uEnvOn.value = 1;
    this.scene.remove(cc);
    this.vm.root.visible = vmv;
    U.uAOOn.value = ao; U.uEmisScale.value = 1;
  }

  async warmup() {
    // draw every material once so shaders are compiled before play
    const g = this.game;
    const r = this.renderer;
    if (this.vm.atlasReady) await this.vm.atlasReady;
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
    if (this.post && (bw !== this.bw || bh !== this.bh)) {
      this.post.setSize(bw, bh); this.bw = bw; this.bh = bh;
      if (this.pre) { this.pre.setSize(bw, bh); this.ssao.setSize(bw, bh); this.vol.setSize(Math.max(1, bw >> 1), Math.max(1, bh >> 1)); U.uAOTexel.value.set(1 / bw, 1 / bh); }
    }
  }

  // live mode: adapt the render scale to the frame time
  frameTime(dt) {
    if (this.test) return;
    this.ft = this.ft * 0.95 + dt * 0.05;
    this.lastScaleChange += dt;
    if (this.lastScaleChange < 1.0) return;
    const lo = this.ft > 1 / 8 ? 0.3 : 0.55;
    if (this.ft > 1 / 50 && this.scale > lo) { this.scale = Math.max(lo, this.scale - (this.ft > 1 / 8 ? 0.2 : 0.1)); this.applyScale(); this.lastScaleChange = 0; }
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
    if (this.camOverride) this.camOverride(cam);
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    this.shiftAim(cam);
    cam.updateMatrixWorld(true);
    // view model camera rides along
    this.vmCam.position.copy(cam.position);
    this.vmCam.quaternion.copy(cam.quaternion);
    this.vmCam.aspect = aspect;
    this.vmCam.fov = this.vmFov || (this.portrait ? 74 : 50);
    this.vmCam.updateProjectionMatrix();
    this.shiftAim(this.vmCam);
    // squeeze the view model's depth into the front 4% of the buffer: it always draws over the world and never clips
    const e = this.vmCam.projectionMatrix.elements;
    for (let c = 0; c < 4; c++) e[c * 4 + 2] = 0.04 * e[c * 4 + 2] - 0.96 * e[c * 4 + 3];
    this.vmCam.projectionMatrixInverse.copy(this.vmCam.projectionMatrix).invert();
    U.uVmProj.value.copy(this.vmCam.projectionMatrix);
  }

  shiftAim(cam) {
    if (this.aimY === 0.5) return;
    const ndc = 1 - 2 * this.aimY;
    cam.projectionMatrix.elements[9] = -ndc;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  render() { this.renderFrame(false); }

  // a development aid: triangles each live shadow caster draws per map
  // dev: frame instance i of a machine part from an offset in its own space, following it every frame
  lookAtPart(name, i = 0, off = [1.5, 0.3, 0], at = [0, 0, 0]) {
    const mesh = this.machines.meshes[name], M = new THREE.Matrix4(), P = new THREE.Vector3(), T = new THREE.Vector3();
    this.camOverride = (c) => {
      if (mesh.count) mesh.getMatrixAt(Math.min(i, mesh.count - 1), M);
      c.position.copy(P.set(...off).applyMatrix4(M));
      c.lookAt(T.set(...at).applyMatrix4(M));
    };
    return mesh.count;
  }

  // dev: the area of each plane facing n on a machine part, by depth (cm)
  planes(name, n = [0, 1, 0]) {
    const g = this.machines.models[name], P = g.attributes.position, I = g.index, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    const bins = {};
    for (let t = 0; t < I.count / 3; t++) {
      A.fromBufferAttribute(P, I.getX(t * 3)); B.fromBufferAttribute(P, I.getX(t * 3 + 1)); C.fromBufferAttribute(P, I.getX(t * 3 + 2));
      const ctr = A.clone().add(B).add(C).divideScalar(3);
      B.sub(A); C.sub(A); B.cross(C);
      const ar = B.length() / 2; B.normalize();
      if (B.x * n[0] + B.y * n[1] + B.z * n[2] < 0.9) continue;
      const k = Math.round((ctr.x * n[0] + ctr.y * n[1] + ctr.z * n[2]) * 100);
      bins[k] = (bins[k] || 0) + ar;
    }
    return Object.entries(bins).filter(([, a]) => a > 0.004).map(([k, a]) => k + ':' + a.toFixed(3)).join(' ');
  }

  shadowReport() {
    const names = new Map();
    for (const k in this.machines.meshes) names.set(this.machines.meshes[k], k);
    return this.shadows.links.filter((L) => L.proxy.visible && L.tris > 300).map((L) => `${names.get(L.src) || L.src.name || '?'}:${L.proxy.parent === this.shadows.pitScene ? 'pit' : 'ortho'}:${Math.round(L.tris / 100) / 10}k`).join(' ');
  }

  // a development aid: the meshes over min triangles, with their layer masks
  meshReport(min = 8000) {
    const o = [];
    this.scene.traverse((m) => {
      if (!m.isMesh) return;
      const g = m.geometry;
      const t = (g.index ? g.index.count : g.attributes.position.count) / 3 * (m.isInstancedMesh ? m.count : 1);
      if (t > min) o.push(`${m.name || (m.parent && m.parent.name) || '?'} L${m.layers.mask} ${Math.round(t / 1000)}k`);
    });
    return o.join(', ');
  }

  renderFrame(warm) {
    const g = this.game, r = this.renderer;
    r.info.reset();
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
    this.vm.root.visible = (g.phase === 'play' && g.player.alive) || warm;
    if (this.vm.root.visible) { this.vm.apply(g, this.vmCam); this.vm.frameFx(this.fx, g); }
    // post uniforms
    const P = this.post.u, p = g.player;
    P.uTime.value = g.time;
    P.uHeat.value = g.phase === 'play' ? clamp((p.temp - 55) / 45, 0, 1) : 0;
    P.uHurt.value = Math.max(0, 1 - p.hurtT * 3) * (g.phase === 'play' ? 1 : 0);
    P.uChroma.value = P.uHurt.value * 0.6 + (p.dashT > 0 ? 0.4 : 0);
    P.uSpeed.value = p.dashT > 0 ? 1 : 0;
    P.uAim.value.set(0.5, 1 - this.aimY);
    // heat shimmer over a hot barrel
    const hk = this.vm.root.visible ? this.vm.heatU[this.vm.cur].value : 0;
    P.uShimK.value = Math.max(0, Math.min(1, (hk - 0.12) * 1.6));
    if (P.uShimK.value > 0 && this.vm.barrelScreen(this._sa || (this._sa = new THREE.Vector3()), this._sb || (this._sb = new THREE.Vector3()))) P.uShimA.value.set(this._sa.x, this._sa.y, this._sb.x, this._sb.y);
    P.uCold.value = Math.max(0, (this.pickT || 0));
    this.pickT = Math.max(0, (this.pickT || 0) - 0.03);
    P.uFlash.value = this.flashT || 0;
    this.flashT = Math.max(0, (this.flashT || 0) - 0.05);
    if (this.exposure) P.uExposure.value = this.exposure;
    // shadows
    const ps = this.passStats = {};
    const mark = (k) => { ps[k] = r.info.render.triangles - (ps._t || 0); ps._t = r.info.render.triangles; };
    if (!this.skipShadows) this.shadows.render(r);
    mark('shadow');
    const cam = this.camera;
    // world prepass and ambient occlusion
    if (this.pre && !this.skipAO) {
      cam.layers.set(L_WORLD);
      this.pre.render(this.scene, cam);
      mark('pre');
      this.ssao.render(this.pre, cam);
      U.tAO.value = this.ssao.texture; U.uAOOn.value = 1;
      if (this.vm.root.visible) this.pre.renderVm(this.scene, cam, L_VM);
      if (!this.skipVol) this.vol.render(this.pre.rt.depthTexture, cam);
      P.tVol.value = this.vol.texture; P.uVolOn.value = this.skipVol ? 0 : 1; P.tDepth.value = this.pre.rt.depthTexture;
      this.fx.setDepth(this.pre.rt.depthTexture, cam, this.pre.rt.width, this.pre.rt.height);
      P.uProj.value.copy(cam.projectionMatrix); P.uVolRes.value.set(this.vol.rtA.width, this.vol.rtA.height);
      cam.layers.set(L_WORLD);
    }
    else this.fx.setDepth(null);
    // the world
    r.setRenderTarget(this.post.rtScene);
    r.setClearColor(0x02040a, 1);
    r.clear(true, true, false);
    // one pass (one MSAA resolve): the guns first (they hide the most), then the hall, the sky, then the effects
    cam.layers.set(L_WORLD); cam.layers.enable(L_SKY); cam.layers.enable(L_WORLD_T); cam.layers.enable(L_FX); cam.layers.enable(L_VM); cam.layers.enable(L_PRIME);
    mark('misc');
    r.render(this.scene, cam);
    mark('main');
    cam.layers.set(L_WORLD);
    if (this.dbg) {
      const D = { ao: [1, this.ssao && this.ssao.texture], normal: [2, this.pre && this.pre.rt.texture], depth: [3, this.pre && this.pre.rt.depthTexture], vol: [2, this.vol && this.vol.texture], pit: [3, this.shadows.pitRT.depthTexture], top: [3, this.shadows.topRT.depthTexture], fan: [3, this.shadows.fanRT.depthTexture], win: [3, this.shadows.winRT && this.shadows.winRT.depthTexture] }[this.dbg];
      if (D) { P.uDebug.value = D[0]; P.tDebug.value = D[1]; }
    } else P.uDebug.value = 0;
    this.post.finish();
    this.stats.calls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
  }
}
