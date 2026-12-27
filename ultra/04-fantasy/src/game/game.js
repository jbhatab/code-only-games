// The game: owns every system, runs the fixed 1/60 s simulation, turns events into feedback
// (sound, shake, particles, hit pause) and stages the run from the stair to the Warden's rest.
import * as THREE from 'three';
import { U, MAX_SPH, LAYER_FX } from '../render/look.js';
import { makeTextures } from '../render/texgen.js';
import { Shadows } from '../render/shadows.js';
import { foliageDepthMaterial } from '../render/materials.js';
import { Sky } from '../render/sky.js';
import { Post } from '../render/post.js';
import { FX } from '../render/fx.js';
import { World, PLAZA_R } from '../world/world.js';
import { DETAIL } from '../world/geo.js';
import { Warden } from '../actors/warden.js';
import { WardenBrain, P1_ROOT } from '../actors/wardenAI.js';
import { Hero } from '../actors/hero.js';
import { HeroView } from '../actors/heroView.js';
import { Foes } from '../actors/foes.js';
import { CamRig } from './camera.js';
import { Bot } from './bot.js';
import { Input } from '../core/input.js';
import { Audio } from '../audio/audio.js';
import { Hud } from '../ui/hud.js';
import { clamp, lerp, smoothstep, easeInOutCubic, easeOutCubic, makeRng } from '../core/math.js';

const DT = 1 / 60;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const rng = makeRng(2024);
const SHED_BONES = ['clav_L', 'clav_R', 'uarm_L', 'uarm_R', 'farm_L', 'farm_R', 'hand_L', 'hand_R', 'head', 'chest'];

function storage(key, val) {
  try {
    if (val === undefined) return window.localStorage.getItem(key);
    window.localStorage.setItem(key, String(val));
  } catch (e) { /* storage refused */ }
  return null;
}

export class Game {
  constructor(renderer, opts) {
    this.renderer = renderer;
    this.TEST = opts.TEST;
    this.phone = opts.phone;
    this.q = { phone: this.phone };
    this.q.soft = false;
    this.state = 'loading';
    this.time = 0;
    this.playTime = 0;
    this.hitStop = 0;
    this.timeScale = 1;
    this.slowT = 0;
    this.stats = { calls: 0, triangles: 0 };
    this.renderScale = 1;
    this.focus = { p: new THREE.Vector3(), w: 0, t: 0 };
    this.pathHint = new THREE.Vector3();
    this.voidY = -52;
    this.won = false;
    this.score = 0;
    this.best = Number(storage('mossbound-best') || 0) || 0;
    this.flags = {};
    this.overT = 0;
    this.flash = { r: 1, g: 0.9, b: 0.7, a: 0 };
    this.uid = 0;
  }

  async init() {
    const r = this.renderer;
    r.info.autoReset = false;
    r.outputColorSpace = THREE.LinearSRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.setClearColor(0x9aa8c0, 1);
    // quality tiers: desktop gets every effect; phones fewer steps and maps; a software renderer only
    // what keeps it alive
    const gl = r.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const q = this.q;
    q.soft = /swiftshader|llvmpipe|software|basic render/i.test(gpu);
    q.gpu = gpu;
    q.msaa = q.soft ? 0 : 4;
    q.ao = !q.phone && !q.soft;
    q.hazeSteps = q.soft ? 6 : q.phone ? 10 : 20;
    q.cloudSteps = q.soft ? 12 : q.phone ? 28 : 44;
    q.lightSteps = q.soft ? 2 : q.phone ? 4 : 6;
    q.towerSteps = q.soft ? 16 : q.phone ? 32 : 64;
    // a software renderer starts small and lets the automatic scale climb if it can
    if (q.soft && !this.TEST) this.renderScale = 0.6;
    const tex = makeTextures(r, q);
    this.tex = tex;
    U.uNoise.value = tex.noise;
    for (const k of ['stone', 'moss', 'metal', 'cloth', 'bark']) {
      U['u' + k[0].toUpperCase() + k.slice(1) + 'A'].value = tex[k + 'A'];
      U['u' + k[0].toUpperCase() + k.slice(1) + 'N'].value = tex[k + 'N'];
    }
    U.uAtlas.value = tex.atlas;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2400);
    this.ui = document.getElementById('ui');
    this.input = new Input(r.domElement, this.ui);
    this.audio = new Audio();
    this.shadows = new Shadows(r, q);
    this.sky = new Sky(r, this.scene, q, tex);
    DETAIL.lite = !!this.phone;
    this.world = new World(this.scene);
    this.world.build();
    this.sky.buildTreePetals(this.blossomSites(), q.phone ? 10 : 28);
    this.warden = new Warden(this);
    this.warden.build(this.scene);
    this.brain = new WardenBrain(this, this.warden);
    this.hero = new Hero(this);
    this.view = new HeroView(this.scene);
    this.foes = new Foes(this, this.scene);
    this.fx = new FX(this.scene);
    this.post = new Post(r, this.q, this.tex);
    this.cam = new CamRig(this.camera);
    this.hud = new Hud(this.ui, this);
    this.bot = new Bot(this);
    // body anchors get the same shape as world anchors for the hook
    for (const a of this.warden.anchorsDef) { a.kind = 'body'; a.uid = this.uid++; }
    for (const a of this.world.anchors) a.uid = this.uid++;
    this.bodyRings = [];
    const ringGeo = new THREE.TorusGeometry(1.1, 0.18, 6, 20);
    for (const a of this.warden.anchorsDef) {
      const m = new THREE.Mesh(ringGeo, this.world.solidRingMat);
      m.visible = false;
      this.scene.add(m);
      this.bodyRings.push(m);
    }
    this._hookables = [];
    this.setupLayers();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    this.hud.el.again.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.init();
      this.audio.play('ui');
      this.restart();
    });
    // the title starts the game on any tap or click
    const titleStart = (e) => {
      if (this.state !== 'title') return;
      e.preventDefault();
      this.audio.init();
      this.audio.play('ui');
      this.input.wantPointerLock = !this.input.touchMode && e.pointerType === 'mouse';
      this.start();
    };
    this.hud.el.title.addEventListener('pointerdown', titleStart);
    window.addEventListener('keydown', (e) => {
      if (this.state === 'title' && (e.code === 'Enter' || e.code === 'Space')) { this.audio.init(); this.start(); }
      else if (this.state === 'over' && this.overT > 1.5 && (e.code === 'Enter' || e.code === 'Space')) { this.audio.init(); this.restart(); }
      if (e.code === 'KeyM') { this.audio.muted = !this.audio.muted; if (this.audio.master) this.audio.master.gain.value = this.audio.muted ? 0 : 0.8; }
    });
    this.toTitle();
    // warm every shader now so nothing hitches in play
    this.warmup();
    this.state = 'title';
  }

  // Glows and sprites draw in the transparent pass; everything solid casts into the right shadow cascade.
  // Where the world's blossom grows: the blossom cards of every piece of the world, binned on a 3 m grid;
  // a bin thick with them is a crown that sheds petals.
  blossomSites() {
    const bins = new Map();
    const v = new THREE.Vector3();
    this.scene.updateMatrixWorld(true);
    this.world.group.traverse((o) => {
      if (!o.userData.foliage || !o.geometry || !o.geometry.attributes.aLeaf) return;
      const P = o.geometry.attributes.position, L = o.geometry.attributes.aLeaf;
      for (let i = 0; i < P.count; i += 4) {
        if (L.getZ(i) !== 0 || L.getW(i) !== 0) continue;
        v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
        const k = Math.round(v.x / 3) + ',' + Math.round(v.y / 3) + ',' + Math.round(v.z / 3);
        const b = bins.get(k) || [0, 0, 0, 0];
        b[0] += v.x; b[1] += v.y; b[2] += v.z; b[3]++;
        bins.set(k, b);
      }
    });
    const out = [];
    for (const b of bins.values()) if (b[3] >= 10) out.push([b[0] / b[3], b[1] / b[3], b[2] / b[3], 1.6]);
    return out.slice(0, this.phone ? 30 : 90);
  }

  setupLayers() {
    const a2c = this.q.msaa > 0;
    this.scene.traverse((o) => {
      if (o.material && o.material.userData && o.material.userData.fx) o.layers.set(LAYER_FX);
      // cut-away windows and leaf edges fade through multisample coverage where there is multisampling
      const m = o.material;
      if (a2c && m && m.isShaderMaterial && !m.transparent && m.fragmentShader.includes('cutAlpha(') && !m.alphaToCoverage) {
        m.defines = { ...(m.defines || {}), A2C: '' };
        m.alphaToCoverage = true;
        m.needsUpdate = true;
      }
    });
    const sh = this.shadows;
    const leafDepth = foliageDepthMaterial();
    const leafy = (root, near, far) => root.traverse((o) => { if (o.userData.foliage) sh.add(o, near, far, leafDepth); });
    for (const p of this.world.platforms) { sh.add(p.mesh, true, true); leafy(p.mesh, true, true); }
    if (this.world.scenery) { sh.add(this.world.scenery, false, true); }
    if (this.warden.shadowMesh) sh.add(this.warden.shadowMesh, false, true);
    for (const m of this.warden.propMeshes || []) sh.add(m, false, true, m.userData.foliage ? leafDepth : null);
    for (const s of this.warden.seals) if (s.mesh) sh.add(s.mesh.children[0], false, true);
    sh.add(this.view.mesh, true, false);
    sh.add(this.view.cape, true, false);
    this.scene.traverse((o) => { if (o.isMesh && o.material === this.foes.mat) sh.add(o, true, true); });
    sh.add(this.fx.debris, true, false);
  }

  warmup() {
    const vis = [];
    this.scene.traverse((o) => { if (!o.visible) { vis.push(o); o.visible = true; } });
    this.fx.beam.visible = true;
    // link every program against the targets it will really draw into (the multisampled scene and the
    // effects buffer), then draw one whole frame with its shadow and post passes
    const r = this.renderer, cam = this.camera, mask = cam.layers.mask;
    cam.layers.enableAll();
    r.setRenderTarget(this.post.main);
    r.compile(this.scene, cam);
    r.setRenderTarget(this.post.hdr);
    r.compile(this.scene, cam);
    r.setRenderTarget(null);
    cam.layers.mask = mask;
    this.render();
    this.render();
    for (const o of vis) o.visible = false;
    this.fx.beam.visible = false;
    this.fx.trail.visible = false;
    this.fx.chain.visible = false;
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const cap = this.phone ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w * dpr * this.renderScale, h * dpr * this.renderScale);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.cam.aspect = w / h;
    document.body.classList.toggle('portrait', h > w);
  }

  setRenderScale(s) {
    s = clamp(s, 0.5, 1);
    if (Math.abs(s - this.renderScale) < 0.01) return;
    this.renderScale = s;
    this.resize();
  }

  // ---------------------------------------------------------------------------------------------
  hookables() {
    const out = this._hookables;
    out.length = 0;
    for (const a of this.world.anchors) if (a.active && a.plat.alive) out.push(a);
    for (const a of this.warden.anchorsDef) if (a.active) out.push(a);
    return out;
  }

  currentSeal() {
    if (this.brain.phase < 1 || this.brain.phase > 3) return null;
    for (const s of this.warden.seals) if (s.active && !s.broken) return s;
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  toTitle() {
    this.state = 'title';
    this.resetRun(false);
    this.brain.reset();
    // on the title the Warden already looms behind the summit, half risen from the clouds, as a promise
    const t = this.warden.tgt;
    t.rootPos.set(P1_ROOT.x - 2, -18.5, P1_ROOT.z - 7);
    this.warden.rootSpring.set(t.rootPos);
    t.lean = 0.3;
    t.look.set(17, 3.5, 47);
    t.lookW = 1;
    this.brain.phase = 0;
    this.brain.state = 'title';
    this.warden.eyeGlow = 1;
    this.hud.showTitle(true, this.best);
    this.hud.hideEnd();
    this.input.enabled = false;
    this.cam.play(1e9, (k, pos, tgt, t) => {
      const portrait = this.cam.aspect < 0.9;
      const a = Math.sin(t * 0.05) * 0.5;
      if (this.cam.aspect > 1.3) pos.set(10 + a * 3, 3.5 + Math.sin(t * 0.21) * 0.3, 48 + a); else pos.set(17 + a * 3, 3.5 + Math.sin(t * 0.21) * 0.3, 47 + a);
      if (this.cam.aspect > 1.3) tgt.set(-30, 12, -40); else tgt.set(-2, portrait ? 15 : 11, -44);
      return portrait ? 74 : 54;
    });
    this.cam.cine.snap = true;
    this.brain.setGrip(0);
    this.brain.setGrip(1);
    const st = this.state;
    for (let i = 0; i < 120; i++) this.tick();
    this.warden.rootSpring.set(t.rootPos);
    this.state = st;
    this.cam.update(1 / 60, this);
    this.audio.setMusic(0);
  }

  start() {
    this.hud.showTitle(false);
    this.hud.hideEnd();
    this.resetRun(false);
    this.state = 'play';
    this.input.enabled = true;
    this.audio.setMusic(1);
    this.hud.hint(this.input.touchMode ? '' : 'WASD', this.input.touchMode ? 'Left thumb to walk' : 'Walk', 3.5);
  }

  restart() {
    const summit = this.flags.reachedSummit;
    this.hud.hideEnd();
    this.resetRun(summit);
    this.state = 'play';
    this.input.enabled = true;
  }

  resetRun(summit) {
    // every climb rolls its own dice
    const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    this.brain.rng = makeRng(seed);
    this.bot.rng = makeRng(seed + 7);
    this.time = this.time || 0;
    this.playTime = 0;
    this.won = false;
    this.overT = 0;
    this.score = 0;
    this.slain = 0;
    this.hitStop = 0;
    this.timeScale = 1;
    this.slowT = 0;
    this.pendingFinale = undefined;
    this.winT = undefined;
    const keepSummit = summit && this.flags.reachedSummit;
    this.flags = { reachedSummit: keepSummit };
    this.focus.w = 0;
    this.fx.clearAll();
    this.foes.reset();
    this.world.resetCourt();
    this.brain.reset();
    this.cam.cine = null;
    this.cam.snap = true;
    U.uStorm.value = 0;
    this.warden.mat.uniforms && this.warden.mat.uniforms.uBloom2 && (this.warden.mat.uniforms.uBloom2.value = 0);
    if (keepSummit) {
      // straight to the court: the Warden already grips the rim
      this.hero.reset(this.world.center, new THREE.Vector3(0, 0, 14), Math.PI);
      this.hero.placeOn(this.world.center, _v.set(0, 0, 14));
      this.hero.plat = this.world.groundAt(this.hero.pos, 1, 1, _v2) || this.world.center;
      this.skipRise();
      this.audio.setMusic(2);
    } else {
      this.hero.reset(this.world.start, new THREE.Vector3(0, 0, 1), Math.PI);
      this.cam.yaw = Math.PI;
      this.cam.pitch = -0.1;
      this.audio.setMusic(1);
    }
    this.flags.reachedSummit = keepSummit;
  }

  skipRise() {
    const b = this.brain, w = this.warden, t = w.tgt;
    b.phase = 1;
    b.setState('p1');
    b.cool = 2;
    w.seals[0].active = true;
    t.rootPos.copy(P1_ROOT);
    w.rootSpring.set(P1_ROOT);
    b.setGrip(0);
    b.setGrip(1);
    for (let i = 0; i < 2; i++) w.handS[i].set(t.hands[i].pos);
    t.lean = 0;
    w.eyeGlow = 1;
    this.flags.risen = true;
    this.flags.reachedSummit = true;
  }

  setBot(on) {
    this.input.botOn = !!on;
    this.bot.reset();
  }

  // ---------------------------------------------------------------------------------------------
  tick() {
    const dt = DT;
    if (this.reel && !this.reelBusy) this.reelTick();
    if (this.input.botOn && this.state === 'play') this.bot.update(dt);
    this.input.sample(dt);
    this.hud.tick(dt);
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      this.cam.update(dt, this);
      return;
    }
    if (this.slowT > 0) {
      this.slowT -= dt;
      this.timeScale = this.slowT > 0 ? 0.3 : 1;
    }
    const dtw = dt * this.timeScale;
    this.time += dtw;
    U.uTime.value = this.time;
    if (this.state === 'play') this.playTime += dt;
    if (this.state === 'over') this.overT += dt;
    this.world.savePrev();
    this.world.update(dtw, this.time);
    // (the film can hold the giant still for a breath: the storm, the knight and the air go on)
    this.brain.update(this.reelHold ? 0 : dtw);
    if (this.state === 'play' || this.state === 'over') {
      this.hero.update(dtw);
      this.foes.update(dtw);
      this.checkShocks();
      this.stage(dtw);
    }
    this.hurtFlash = Math.max(0, (this.hurtFlash || 0) - dt * 3);
    this.fadeT = Math.max(0, (this.fadeT || 0) - dt);
    if (this.pendingGather !== undefined) {
      this.pendingGather -= dt;
      if (this.pendingGather <= 0) {
        this.pendingGather = undefined;
        this.hero.placeOn(this.world.center, _v.set(0, 0, 3));
      }
    }
    if (this.pendingFinale !== undefined) {
      this.pendingFinale -= dt;
      if (this.pendingFinale <= 0) {
        this.pendingFinale = undefined;
        const h = this.hero, c = this.world.center;
        h.placeOn(c, _v.set(0, 0, 4.5));
        h.mode = 'cine';
        h.yaw = Math.PI;
        h.invuln = 99;
        h.hp = Math.max(h.hp, 1);
        this.flash.r = 1; this.flash.g = 0.97; this.flash.b = 0.88; this.flash.a = 0.9;
        this.fx.petals(h.pos, 40, { speed: 5, spread: 3, life: 5 });
      }
    }
    this.shedDust(dtw);
    this.fx.update(dtw, this.time);
    this.focus.w = Math.max(0, this.focus.w - dt * 0.5);
    this.cam.update(dt, this);
    // smooth global looks
    U.uStorm.value = this.brain.storm;
    // under the deck the sky gives little light: the low sun beneath it carves the stone in gold and shadow
    U.uEnvI.value = 1 - this.brain.storm * 0.55;
    const wm = this.warden.mat.uniforms;
    if (wm && wm.uBloom2) wm.uBloom2.value = this.brain.bloom;
    this.flash.a = Math.max(0, this.flash.a - dt * 2.2);
    if (this.brain.storm > 0.5 && rng() < dt * 0.12) this.lightning();
    this.lightT = Math.max(0, (this.lightT || 0) - dt * 3);
    this.sky.uFlash.value = this.lightT;
    // the strike lights the world for a breath, in two flickers
    U.uFlashL.value = this.lightT * (0.6 + 0.4 * Math.sin(this.lightT * 40));
  }

  lightning() {
    this.lightT = 1;
    this.audio.play('thunder');
  }

  // Story beats along the stair, and the end of the run.
  stage(dt) {
    const h = this.hero, w = this.world, f = this.flags;
    const plat = h.mode === 'ground' ? h.plat : null;
    // the path ahead, for the camera's gentle bias on the stair
    if (!f.risen) {
      if (!f.p1Foes) this.pathHint.set(0, -20, 98);
      else if (!f.p2Foes) this.pathHint.set(10, -10, 62);
      else this.pathHint.set(2, 4, 10);
    }
    if (plat === w.p1 && !f.p1Foes) {
      f.p1Foes = true;
      this.foes.spawn(w.p1, 1.5, -3.5, false);
    }
    if (plat === w.stairB && !f.gapHint) {
      f.gapHint = true;
    }
    if (f.gapHint && !f.hookHinted && h.hookTarget && h.hookTarget.tag === 'gap') {
      f.hookHinted = true;
      this.hud.hint(this.input.touchMode ? '' : 'E', 'Hook the ring', 4);
    }
    if (plat === w.p2 && !f.p2Foes) {
      f.p2Foes = true;
      this.foes.spawn(w.p2, -3, -2, false);
      this.foes.spawn(w.p2, 3.5, -1, false);
      this.foes.spawn(w.p2, 0.5, -6, true);
    }
    // the Warden rises when the knight steps onto the summit court
    if (!f.risen && plat && plat.kind === 'shard') {
      f.risen = true;
      f.reachedSummit = true;
      this.beginRise();
    }
    if (f.riseCine && this.brain.state === 'rise' && this.input.anyPress && this.brain.t > 2 && !f.skipped) {
      f.skipped = true;
      this.brain.t = Math.max(this.brain.t, 8.6);
      this.cam.cine = null;
      this.endRiseCine();
    }
    if (f.riseCine && this.brain.state !== 'rise') this.endRiseCine();
    // end of the run
    if (this.state === 'play') {
      if (h.mode === 'dead' && h.deadT > 2.2) this.finish(false);
      if (this.won && this.winT !== undefined) {
        this.winT += dt;
        if (this.winT > 2.6) this.finish(true);
      }
    }
  }

  beginRise() {
    const h = this.hero;
    this.foes.reset();
    this.brain.startRise();
    this.flags.riseCine = true;
    this.input.enabled = false;
    h.mode = 'cine';
    h.act = null;
    h.vel.set(0, 0, 0);
    // stand the knight at the south of the court, facing the rim
    const p = this.world.groundAt(_v.set(0, 2, 15), 3, 4, _v2);
    if (p) { h.placeOn(p, _v3.copy(_v2).applyMatrix4(p.inv)); h.mode = 'cine'; }
    h.yaw = Math.PI;
    this.audio.setMusic(2);
    const hp = h.pos.clone();
    const aspect = () => this.cam.aspect < 0.9;
    this.cam.play(9.2, (k, pos, tgt, t) => {
      const wp = this.warden.headPos(_v3);
      if (t < 4.2) {
        const s = t / 4.2;
        pos.set(hp.x + 3 - s * 1.5, hp.y + 1.2, hp.z + 6.5 - s * 1.5);
        tgt.set(0, lerp(-8, 6, s), -36);
        return aspect() ? 78 : 60;
      }
      if (t < 6.8) {
        const s = (t - 4.2) / 2.6;
        pos.set(lerp(22, 16, s), lerp(2, 4, s), lerp(26, 22, s));
        tgt.set(0, lerp(10, 16, s), -38);
        return aspect() ? 84 : 66;
      }
      const s = (t - 6.8) / 2.4;
      pos.set(hp.x - 2.5, hp.y + 0.9, hp.z + 5.5 - s);
      tgt.copy(wp).lerp(_v.set(hp.x, hp.y + 8, hp.z - 10), 0.35);
      return aspect() ? 80 : 62;
    });
  }

  endRiseCine() {
    this.flags.riseCine = false;
    this.input.enabled = true;
    if (this.hero.mode === 'cine') this.hero.mode = 'ground';
    this.cam.yaw = Math.PI;
    this.cam.pitch = 0.15;
    this.cam.userT = 9;
    this.hud.hint(this.input.touchMode ? '' : 'E', 'Climb its arm to the burning seal', 5);
  }

  finish(won) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.overT = 0;
    const h = this.hero;
    const seals = this.warden.seals.filter((s) => s.broken).length;
    let score = seals * 1500 + this.slain * 100 + h.stats.perfect * 75;
    if (won) score += Math.max(0, Math.round(3000 - this.playTime * 7)) + Math.round(h.hp * 8);
    this.score = score;
    const isNew = score > this.best;
    if (isNew) { this.best = score; storage('mossbound-best', score); }
    this.hud.showEnd(won, { seals, time: this.playTime, perfect: h.stats.perfect, score }, this.best, isNew);
    this.audio.setMusic(won ? 5 : -1);
    if (!won) this.audio.play('death');
  }

  // ---------------------------------------------------------------------------------------------
  // Hits and their feedback
  heroStrike(kind, dmg, reach, arc, charge = 0) {
    const h = this.hero;
    const heavy = kind === 'heavy' || kind === 'bigstab';
    if (h.mode === 'body') {
      const s = this.currentSeal();
      h.chest(_v);
      if (s && _v.distanceTo(s.pos) < reach + 1.2) {
        this.brain.sealHit(s, dmg);
        this.hitStop = heavy ? 0.12 : 0.07;
        this.cam.shake(heavy ? 0.5 : 0.3);
        this.fx.sparks(s.pos, heavy ? 26 : 14, { color: [1, 0.8, 0.4], speed: 10, lift: 0.6 });
        this.fx.glowBurst(s.pos, heavy ? 14 : 7, { speed: 6, size: 0.9 });
        this.audio.play('sealHit');
        this.audio.play(heavy ? 'growl' : 'growl', 0.7);
        this.flash.a = Math.max(this.flash.a, heavy ? 0.18 : 0.08);
        this.view.flash = 0.5;
      } else {
        // the sword bites stone
        h.chest(_v).addScaledVector(h.bodyN, -0.5);
        this.fx.sparks(_v, 6, { speed: 6 });
        this.fx.puff(_v, 2, { size: 0.5, speed: 1.5, color: [0.7, 0.66, 0.6] });
        this.audio.play('hitStone');
      }
      return;
    }
    const n = this.foes.strike(kind, dmg, h.pos, h.yaw, reach, arc, charge);
    if (n > 0) {
      this.hitStop = heavy ? 0.11 : 0.06;
      this.cam.shake(heavy ? 0.4 : 0.22);
    } else {
      // swinging at the Warden's fingers from the court
      const f = _v.set(Math.sin(h.yaw), 0, Math.cos(h.yaw)).multiplyScalar(1.6).add(h.pos);
      f.y += 1;
      if (this.warden.sdf(f.x, f.y, f.z) < 0.8) {
        this.fx.sparks(f, 8, { speed: 6 });
        this.audio.play('hitStone');
        this.hitStop = 0.04;
      }
    }
  }

  onSwing(kind, c) {
    if (kind === 'light' || kind === 'stab') this.audio.play('swing');
    else if (kind === 'heavyWind') this.audio.play('heavyWind');
    else if (kind === 'heavy') { this.audio.play('heavySwing'); this.cam.shake(0.08); }
  }

  onFoeHit(p, f, kind, killed) {
    this.audio.play('foeHit');
    this.fx.sparks(p, kind === 'heavy' ? 14 : 8, { color: [1, 0.9, 0.6], speed: 7 });
    this.fx.puff(p, 4, { color: [0.45, 0.6, 0.3], size: 0.6, speed: 2.5 });
    this.fx.petals(p, 5, { leaf: true, speed: 4, life: 1.6 });
    this.view.flash = 0.25;
  }
  onFoeBlock(p, f) {
    this.audio.play('block');
    this.fx.sparks(p, 12, { color: [1, 1, 0.9], speed: 9 });
    this.hitStop = 0.05;
    if (!this.flags.shellHint) {
      this.flags.shellHint = true;
      this.hud.hint(this.input.touchMode ? '' : 'Right click', 'Heavy strike breaks shells', 4);
    }
  }
  onFoeDeath(f) {
    this.slain++;
    _v.set(f.pos.x, f.pos.y + 0.6, f.pos.z);
    this.audio.play('foeDie');
    this.fx.petals(_v, 22, { speed: 4, spread: 0.6, life: 2.4 });
    this.fx.puff(_v, 5, { color: [0.72, 0.7, 0.55], size: 0.6, speed: 2.4 });
    this.fx.glowBurst(_v, 8, { color: [1, 0.85, 0.5], speed: 3 });
  }
  onFoeNotice(f) {
    this.audio.play('foeChirp');
    if (!this.flags.strikeHint) {
      this.flags.strikeHint = true;
      this.hud.hint(this.input.touchMode ? '' : 'Click', 'Strike', 3.5);
    }
  }
  onFoeWindup(f) {
    this.audio.play('foeWindup');
    if (!this.flags.rollHint && this.flags.strikeHint) {
      this.flags.rollHint = true;
      this.hud.hint(this.input.touchMode ? '' : 'Space', 'Roll through the lunge', 3);
    }
  }
  onFoeLanded() {}

  onHeroHurt(dmg, power, src) {
    this.audio.play('hurt');
    this.cam.shake(power >= 2 ? 0.7 : 0.4);
    this.hurtFlash = 1;
    this.hitStop = power >= 2 ? 0.09 : 0.05;
    this.hero.chest(_v);
    this.fx.sparks(_v, 10, { color: [1, 0.5, 0.3], speed: 6 });
  }
  onHeroDeath() {
    this.audio.play('death');
    this.cam.shake(0.5);
  }
  onPerfectDodge(src) {
    this.audio.play('perfect');
    this.slowT = 0.45;
    this.hud.perfect();
    this.flash.r = 1; this.flash.g = 0.92; this.flash.b = 0.7;
    this.flash.a = 0.2;
    this.hero.chest(_v);
    this.fx.glowBurst(_v, 16, { speed: 5, size: 0.5 });
  }
  onDodge(p) {
    this.audio.play('dodge');
    this.fx.puff(p, 4, { size: 0.5, speed: 2, life: 0.8 });
  }
  onFootstep(p, sp) {
    this.audio.play('step', sp / 6);
    if (sp > 4 && rng() < 0.5) this.fx.puff(p, 1, { size: 0.35, speed: 0.8, life: 0.7, alpha: 0.5 });
  }
  onLand(p, k) {
    this.audio.play('land', k);
    this.fx.puff(p, Math.round(3 + k * 5), { size: 0.6, speed: 2.5 * k + 1 });
    if (k > 0.7) this.cam.shake(0.15);
  }
  onHop() { this.audio.play('dodge'); }
  onHookThrow(a) { this.audio.play('hookThrow'); }
  onHookPull(a) { this.audio.play('hookPull'); }
  onGrab(p) {
    this.brain.shakeCool = Math.max(this.brain.shakeCool, 3.5);
    this.audio.play('grab');
    this.fx.puff(p, 4, { size: 0.6, speed: 1.5, color: [0.5, 0.6, 0.35] });
    if (!this.flags.climbHint) {
      this.flags.climbHint = true;
      this.hud.hint(this.input.touchMode ? '' : 'Click', 'Strike the seal. Hold on when it shakes', 5);
    }
  }
  onLeap() { this.audio.play('dodge'); }
  onHeroFallOff() { this.audio.play('voidFall'); }
  onVoidFall() {
    this.audio.play('voidFall');
    this.fadeT = 1.2;
  }

  // shockwave rings hurt a knight on the ground as they pass
  checkShocks() {
    const h = this.hero;
    for (const s of this.fx.shocks) {
      if (s.hit || h.mode !== 'ground') continue;
      const d = Math.hypot(h.pos.x - s.pos.x, h.pos.z - s.pos.z);
      if (Math.abs(d - s.r) < 0.9 && Math.abs(h.pos.y - s.y) < 2.5) {
        s.hit = true;
        h.hurt(s.dmg, h.pos.x - s.pos.x, h.pos.z - s.pos.z, 1, 'shock');
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Scale: as the giant moves, dust and grit pour off its shoulders and limbs and pebbles drop away into
  // the cloud (a still one now and then lets one go); mist curls round its legs where they stand in the
  // sea. Its own random stream, so the fight's dice are untouched.
  shedDust(dt) {
    const w = this.warden, B = w.B;
    if (!B || !B.chest || dt <= 0 || this.state === 'title') return;
    const S = this._shed || (this._shed = { rng: makeRng(91), prev: new Map(), mistT: 0 });
    const r = S.rng;
    for (const n of SHED_BONES) {
      if (!B[n]) continue;
      const p = w.bonePos(n, _v);
      const q = S.prev.get(n);
      if (!q) { S.prev.set(n, p.clone()); continue; }
      const sp = Math.min(40, p.distanceTo(q) / dt);
      q.copy(p);
      const rate = Math.min(5, sp * 0.35) + 0.05;
      if (r() < rate * dt) {
        _v2.set((r() - 0.5) * 5, -1 - r() * 2, (r() - 0.5) * 5).add(p);
        this.fx.puff(_v2, 2, { size: 1.4, speed: 0.5, life: 3.2, alpha: 0.32, color: [0.6, 0.56, 0.5], grav: 1.6, up: 0.2, spread: 2.5 });
        if (r() < 0.7) this.fx.rubble(_v2, 1 + ((r() * 2) | 0), { speed: 1.2, size: 0.22 + r() * 0.3, spread: 1.5, up: 0.15, life: 4 });
      }
    }
    // mist round the legs, where they stand in the sea
    S.mistT -= dt;
    if (S.mistT <= 0) {
      S.mistT = 0.3 + r() * 0.2;
      const leg = r() < 0.5 ? 'shin_L' : 'shin_R';
      if (B[leg]) {
        w.bonePos(leg, _v);
        _v.x += (r() - 0.5) * 18;
        _v.z += (r() - 0.5) * 18;
        _v.y = -36 + r() * 8;
        this.fx.mist(_v, 1, { size: 9, spread: 6, rise: 0.8, speed: 1.2, life: 7, alpha: 0.4 });
      }
    }
  }

  onWardenEvent(name, d) {
    const fx = this.fx, a = this.audio, h = this.hero;
    switch (name) {
      case 'rise':
        a.play('rise');
        this.cam.shake(0.6, true);
        for (let i = 0; i < 10; i++) fx.mist(_v.set((rng() - 0.5) * 60, -20, -44 + (rng() - 0.5) * 30), 3, { size: 9, spread: 10, rise: 3, life: 6, alpha: 0.6 });
        break;
      case 'grip':
        a.play('slam', 0.7);
        this.cam.shake(0.5, true);
        for (let i = 0; i < 2; i++) {
          this.brain.gripPos(i, _v);
          _v.y = 0;
          fx.puff(_v, 18, { size: 2.4, speed: 7 });
          fx.rubble(_v, 8, { speed: 9 });
        }
        break;
      case 'roar':
        a.play('roar');
        this.cam.shake(0.9, true);
        this.warden.mouthPos(_v);
        fx.mist(_v, 6, { size: 6, spread: 3, speed: 6, life: 2 });
        this.focusOn(_v, 0.8, 2.5);
        break;
      case 'phase': {
        const n = d;
        const titles = ['', 'The Grasp', 'The Shattered Court', 'The Crown'];
        this.hud.toast(['', 'I', 'II', 'III'][n], titles[n]);
        a.setMusic(n + 1);
        break;
      }
      case 'slamTell':
        a.play('slamTell');
        a.play('growl', 0.8);
        this.focusOn(_v.copy(d.target).lerp(this.warden.bonePos(d.side === 0 ? 'hand_L' : 'hand_R', _v2), 0.5), 0.7, d.windup);
        break;
      case 'slamSwing':
        a.play('whoosh');
        break;
      case 'slamImpact': {
        const p = d.target;
        a.play('slam');
        const dist = Math.hypot(h.pos.x - p.x, h.pos.z - p.z);
        this.cam.shake(Math.max(0.25, 0.9 - dist / 40), true);
        this.cam.shake(Math.max(0.1, 0.5 - dist / 30));
        fx.puff(p, 26, { size: 2.6, speed: 9, spread: 5 });
        fx.rubble(p, 14, { speed: 11, size: 0.6, spread: 4 });
        fx.sparks(p, 18, { speed: 12, lift: 0.5 });
        fx.shockwave(_v.copy(p), 6, 19, 17, 14);
        // the palm itself
        if (h.mode === 'ground' && dist < 6.6 && Math.abs(h.pos.y - p.y) < 3) {
          h.hurt(30, h.pos.x - p.x, h.pos.z - p.z, 2, 'slam');
        }
        break;
      }
      case 'sweepTell':
        a.play('growl', 0.8);
        this.focusOn(this.warden.bonePos(d.side === 0 ? 'hand_L' : 'hand_R', _v), 0.6, 1.3);
        break;
      case 'sweepGo':
        a.play('sweep');
        break;
      case 'breathTell':
        a.play('inhale');
        this.focusOn(this.warden.mouthPos(_v), 0.7, 2.2);
        break;
      case 'breathGo':
        a.play('breath');
        this.cam.shake(0.3, true);
        break;
      case 'shakeTell':
        a.play('growl', 1);
        break;
      case 'shakeGo':
        a.play('shake');
        this.cam.shake(0.6, true);
        h.chest(_v);
        fx.puff(_v, 6, { size: 1.2, speed: 3, color: [0.6, 0.62, 0.5] });
        fx.rubble(_v, 5, { speed: 5, size: 0.3 });
        break;
      case 'sealBroken': {
        const s = this.warden.seals[d];
        a.play('sealBreak');
        a.play('roar');
        fx.glowBurst(s.pos, 60, { speed: 12, size: 1.4, life: 2 });
        fx.sparks(s.pos, 50, { speed: 16, lift: 0.8, life: 1 });
        fx.petals(s.pos, 40, { speed: 8, spread: 2, life: 4 });
        this.flash.r = 1; this.flash.g = 0.95; this.flash.b = 0.8; this.flash.a = 0.6;
        this.slowT = 0.8;
        this.cam.shake(1, true);
        h.hp = Math.min(h.maxHp, h.hp + 35);
        this.focusOn(s.pos, 1, 2);
        break;
      }
      case 'shatter':
        a.play('shatter');
        this.cam.shake(1.2, true);
        this.cam.shake(0.6);
        for (const sh of this.world.shards) {
          _v.set(0, 0, 0).applyMatrix4(sh.matrix);
          const c = _v2.set(Math.cos(sh.mid) * 10, -1, Math.sin(sh.mid) * 10);
          if (sh.shardIndex === 0) c.set(0, -1, 0);
          fx.puff(c, 10, { size: 3, speed: 8, spread: 6 });
          fx.rubble(c, 6, { speed: 12, size: 0.8, spread: 5 });
        }
        if (h.mode === 'ground') {
          h.act = { name: 'down', t: 0.2, dur: 1.15 };
          h.vel.set(0, 0, 0);
        }
        break;
      case 'gatherKnight': {
        const c = this.world.center;
        if (!(h.mode === 'ground' && h.plat === c)) {
          // a gust of light lifts the knight onto the stone the Warden is taking
          this.fadeT = 1.2;
          this.pendingGather = 0.55;
        }
        break;
      }
      case 'lift':
        a.play('groan');
        this.cam.shake(0.5, true);
        break;
      case 'tiltTell':
        a.play('tilt');
        a.play('growl', 0.7);
        break;
      case 'tiltGo':
        this.cam.shake(0.4, true);
        break;
      case 'leanTell':
        a.play('groan');
        this.focusOn(this.warden.headPos(_v), 0.6, 3);
        break;
      case 'wade':
        fx.mist(d, 2, { size: 8, spread: 6, rise: 2, life: 4, alpha: 0.5 });
        if (rng() < 0.2) a.play('wade');
        break;
      case 'lastRoar':
        a.play('roar');
        a.play('victory');
        a.setMusic(5);
        this.flash.a = 0.5;
        this.beginFinale();
        break;
      case 'rest':
        this.won = true;
        this.winT = 0;
        break;
    }
  }

  // The last seal breaks: the knight is set down on the old stone and the camera pulls back while the
  // Warden bows, blooms and sinks into the clouds.
  beginFinale() {
    const h = this.hero;
    this.input.enabled = false;
    this.pendingFinale = 0.85;
    this.cam.play(1e9, (k, pos, tgt, t) => {
      const head = this.warden.headPos(_v3);
      if (t < 0.85) {
        pos.copy(head).add(_v.set(6, 5, 24));
        tgt.copy(head);
        return this.cam.aspect < 0.9 ? 70 : 52;
      }
      const s = smoothstep(0.85, 13, t);
      const e = s * s * (3 - 2 * s);
      const hp = h.pos;
      pos.set(hp.x + lerp(2.2, -15, e), hp.y + lerp(1.1, 2.2, e), hp.z + lerp(4.5, 22, e));
      tgt.set(lerp(hp.x, 0, e), lerp(hp.y + 4, hp.y + 5, e) + Math.max(0, head.y - hp.y) * 0.3 * (1 - e), lerp(hp.z - 10, -26, e));
      return (this.cam.aspect < 0.9 ? 82 : 58) + e * 6;
    });
  }

  focusOn(p, w, dur) {
    this.focus.p.copy(p);
    this.focus.w = Math.max(this.focus.w, w);
  }

  // ---------------------------------------------------------------------------------------------
  render() {
    const r = this.renderer;
    r.info.reset();
    // a store picture carries no HUD; it comes back the moment the staged lens lets go
    if (this.beautyHud && !(this.cam.cine && this.cam.cine.staged)) { this.ui.style.visibility = ''; this.beautyHud = false; }
    const h = this.hero;
    this.view.sync(h, this.camera, this.time);
    this.view.root.visible = this.state !== 'title';
    this.view.cape.visible = this.view.root.visible;
    this.view.lanternGlow.visible = this.view.root.visible && h.mode !== 'dead';
    this.view.updateTrail(h, this.fx);
    // cut a stippled window through the Warden wherever it stands between the lens and the knight
    const cut = this.warden.cut;
    if (this.state === 'play' && (h.mode === 'body' || h.mode === 'ground') && !(this.cam.cine && this.cam.cine.noCut)) {
      cut.a.value.copy(this.camera.position);
      cut.b.value.copy(h.pos);
      if (h.mode === 'body') cut.b.value.addScaledVector(h.bodyN, 0.9);
      else cut.b.value.y += 1;
      cut.r.value = h.mode === 'body' ? 2.6 : 1.8;
    } else cut.r.value = 0;
    this.warden.syncVisuals(this.camera);
    // a stream off his left shoulder runs down the arm and leaves it at the elbow, falling plumb past the
    // forearm into the cloud, its sheet turned half toward the front
    if (!this.shoulderFall) {
      this.shoulderFall = this.sky.fallMesh();
      this.shoulderFallLocal = new THREE.Vector3(27.0 - 22.0, 14.5 - 17.0, 14.5 - 13.0);
    }
    if (this.warden.B && this.warden.B.farm_L) {
      const m = this.warden.B.farm_L.obj.matrixWorld.elements;
      _v.copy(this.shoulderFallLocal).applyMatrix4(this.warden.B.farm_L.obj.matrixWorld);
      _v2.set(m[0] + m[8] * 0.8, 0, m[2] + m[10] * 0.8);
      this.sky.placeFall(this.shoulderFall, _v, _v2, 1.8, Math.max(20, _v.y + 52));
    }
    this.foes.sync(this.camera, this.time);
    this.sky.update(this.camera, this.time);
    this.sky.updateEnv(false);
    this.syncAnchors();
    // the grapple chain
    if (h.mode === 'grapple') {
      this.fx.setChain(this.view.lanternPos, h.grap.tip, true);
    } else this.fx.setChain(_v, _v, false);
    // shadows from the Warden's body and the knight
    this.updateShadows();
    // birds wheel round the Warden's head
    this.warden.headPos(this.sky.birdU.uFlock.value);
    this.sky.birdU.uFlock.value.y += 4;
    // (under the storm the sun still shines in low beneath the deck: its shafts are the drama)
    this.post.atmoMat.uniforms.uShaft.value = 1 + U.uStorm.value * 0.3;
    // sun shadows: a sharp map round the knight, a wide one over the whole fight
    _v.copy(h.pos);
    _v.y += 1;
    if (this.state === 'title') _v.set(0, 0, 10);
    this.warden.bonePos('chest', _v2);
    _v3.copy(_v).lerp(_v2, 0.35);
    this.shadows.render(this.scene, _v, _v3, this.time);
    // feedback overlays
    const pu = this.post.u;
    pu.uHurt.value = Math.max(this.hurtFlash * 0.8, h.hp < 30 && this.state === 'play' ? 0.25 + Math.sin(this.time * 6) * 0.08 : 0);
    pu.uFlash.value.set(this.flash.r, this.flash.g, this.flash.b, this.flash.a);
    pu.uDesat.value = h.mode === 'dead' ? Math.min(0.8, h.deadT * 0.5) : this.timeScale < 1 ? 0.25 : 0;
    pu.uFade.value = this.fadeT > 0 ? Math.sin(Math.min(1, this.fadeT / 1.2) * Math.PI) * 0.85 : 0;
    pu.uLetter.value = this.cam.cine && !this.cam.cine.noBars && this.state === 'play' ? 1 : 0;
    // a staged close shot focuses on the knight like a long lens; play never blurs
    const dof = this.cam.cine && this.cam.cine.dof && !this.phone;
    if (dof) {
      const fd = this.camera.position.distanceTo(_v.copy(h.pos).setY(h.pos.y + 1));
      pu.uDof.value.set(fd, this.cam.cine.dof * this.post.h / 1080, 9 * this.post.h / 1080, 1);
    } else pu.uDof.value.w = 0;
    this.input.setHookReady(!!h.hookTarget && this.state === 'play');
    this.input.setClimbing(h.mode === 'body');
    this.hud.update(1 / 60, this.camera);
    this.fx.upload();
    this.post.render(this.scene, this.camera);
    this.stats.calls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
    this.audio.updateMusic();
    this.audio.setWind(U.uStorm.value + (h.mode === 'body' ? 0.4 : 0));
  }

  syncAnchors() {
    const ws = this.world.anchors;
    for (const a of ws) {
      a.ring.visible = a.active && a.plat.alive && !this.cam.cine;
    }
    const t = this.time;
    for (let i = 0; i < this.warden.anchorsDef.length; i++) {
      const a = this.warden.anchorsDef[i];
      const m = this.bodyRings[i];
      m.visible = a.active && !this.cam.cine;
      if (!m.visible) continue;
      m.position.copy(a.pos).addScaledVector(a.normal, 0.6);
      m.quaternion.setFromUnitVectors(_v.set(0, 0, 1), a.normal);
      const s = 1 + Math.sin(t * 5) * 0.08;
      m.scale.setScalar(s);
    }
  }

  updateShadows() {
    const sph = U.uSph.value;
    const w = this.warden;
    const names = ['chest', 'spine', 'head', 'uarm_L', 'farm_L', 'hand_L', 'uarm_R', 'farm_R', 'hand_R', 'clav_L', 'clav_R', 'neck', 'pelvis'];
    let i = 0;
    for (const n of names) {
      if (i >= MAX_SPH - 1) break;
      const b = w.B[n];
      const o = b.idx * 8, c = w.caps;
      sph[i++].set((c[o] + c[o + 3]) / 2, (c[o + 1] + c[o + 4]) / 2, (c[o + 2] + c[o + 5]) / 2, (c[o + 6] + c[o + 7]) / 2 * 1.05);
    }
    while (i < MAX_SPH - 1) sph[i++].set(0, -999, 0, 0.01);
    const h = this.hero;
    if (this.state !== 'title') sph[MAX_SPH - 1].set(h.pos.x, h.pos.y + 0.9, h.pos.z, 0.42);
    else sph[MAX_SPH - 1].set(0, -999, 0, 0.01);
  }

  // ---------------------------------------------------------------------------------------------
  getState() {
    const h = this.hero, b = this.brain;
    const s = this.currentSeal();
    return {
      phase: this.state === 'loading' ? 'title' : this.state,
      time: Math.round(this.playTime * 100) / 100,
      score: this.score,
      over: this.state === 'over',
      won: this.won && this.state === 'over',
      stage: b.phase === 0 ? (this.flags.risen ? 'rise' : 'stair') : ['stair', 'grasp', 'shattered', 'crown', 'rest'][b.phase],
      wardenState: b.state + (b.atk ? ':' + b.atk.kind + ':' + b.atk.stage : ''),
      hp: Math.round(h.hp),
      stamina: Math.round(h.st),
      mode: h.mode,
      act: h.act ? h.act.name : '',
      seals: this.warden.seals.map((x) => (x.broken ? 'X' : x.active ? Math.ceil(x.hp) : '-')).join(''),
      sealDist: s ? Math.round(h.pos.distanceTo(s.pos) * 10) / 10 : -1,
      foes: this.foes.count(),
      slain: this.slain,
      perfect: h.stats.perfect,
      hits: h.stats.hits,
      falls: h.stats.falls,
      pos: [h.pos.x, h.pos.y, h.pos.z].map((v) => Math.round(v * 10) / 10),
      bot: this.input.botOn,
      best: this.best,
    };
  }

  // Debug: step n times by dt seconds and return a compact log line for each.
  trace(n, dt) {
    const L = [];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < Math.round(dt * 60); k++) this.tick();
      const h = this.hero, s = this.currentSeal(), b = this.brain;
      L.push([this.playTime.toFixed(0), b.state + (b.atk ? ':' + b.atk.kind + ':' + b.atk.stage : ''), h.mode, h.stance || '', h.mode === 'body' ? this.warden.bones[h.bodyBi].name : '-',
        Math.round(h.hp), Math.round(h.st), s ? Math.round(h.pos.distanceTo(s.pos)) : -1, h.pos.toArray().map((v) => v.toFixed(0)).join(','),
        'in', this.input.move.x.toFixed(1), this.input.move.y.toFixed(1), 'ny', h.bodyN.y.toFixed(1)].join(' '));
      if (this.state === 'over') break;
    }
    return L.join(' | ');
  }

  // Debug: hold the camera at a point looking at another.
  viewFrom(x, y, z, tx, ty, tz, fov = 60) {
    this.cam.play(1e9, (k, pos, tgt) => { pos.set(x, y, z); tgt.set(tx, ty, tz); return fov; });
    this.cam.snap = true;
    this.cam.update(1 / 60, this);
  }

  // Debug: wake the sound and fire every voice once, reporting any that throw.
  audioTest(names) {
    const a = this.audio;
    a.init();
    const bad = [];
    for (const n of names.split(' ')) { try { a.play(n, 1); } catch (e) { bad.push(n + ': ' + e.message); } }
    for (let m = 0; m < 5; m++) { try { a.setMusic(m); a.updateMusic(); } catch (e) { bad.push('music ' + m + ': ' + e.message); } }
    return 'on ' + a.on + ' ' + (a.ctx && a.ctx.state) + ' bad [' + bad.join(', ') + ']';
  }

  // Debug: the knight close up, doing something for t seconds.
  closeUp(kind, t, side = 1) {
    this.stageScene('hero');
    this.brain.cool = 99;
    const h = this.hero;
    h.placeOn(this.world.center, _v.set(2, 0, 8));
    h.yaw = Math.PI * 0.5;
    this.cam.cine = null;
    for (let i = 0; i < 20; i++) this.tick();
    if (kind === 'foes') {
      this.foes.spawn(this.world.center, 5, 6.5, false);
      this.foes.spawn(this.world.center, 4.5, 9.8, true);
      kind = '';
    }
    if (kind) { h.queued = kind; h.queuedT = 0.3; }
    if (kind === 'heavy') this.input.held.heavy = true;
    const n = Math.round(t * 60);
    for (let i = 0; i < n; i++) { if (kind === 'heavy') this.input.held.heavy = i < 40; this.tick(); }
    const p = h.pos.clone();
    this.viewFrom(p.x + Math.sin(h.yaw + side * 1.2) * 4.2, p.y + 1.6, p.z + Math.cos(h.yaw + side * 1.2) * 4.2, p.x, p.y + 1.0, p.z, 50);
    return h.act ? h.act.name + ' ' + h.act.t.toFixed(2) : 'none';
  }

  // Debug: stage phase n with the knight clinging at a body anchor (by index) and the bot on.
  climbTest(n, ai) {
    this.stageScene('hero');
    this.cam.cine = null;
    this.toPhase(n);
    for (let i = 0; i < 30; i++) this.tick();
    const a = this.warden.anchorsDef[ai];
    this.hero.attach(this.warden.bones.indexOf(a.bone), a.pos.clone());
    this.setBot(true);
    this.brain.cool = 99;
    return a.bone.name;
  }

  // Jump straight to staged, playable moments for screenshots and tests.
  stageScene(name) {
    if (!this.reelBusy) this.reel = null;
    this.reelHold = false;
    this.setBot(false);
    this.hud.showTitle(false);
    this.hud.hideEnd();
    this.state = 'play';
    this.input.enabled = true;
    this.flags.reachedSummit = true;
    this.resetRun(true);
    const h = this.hero, b = this.brain, w = this.warden;
    const run = (sec) => { const n = Math.round(sec * 60); for (let i = 0; i < n; i++) this.tick(); };
    if (name === 'hero') {
      // the knight stands on the summit, the Warden looming over the rim; the camera low behind him
      b.cool = 99;
      h.placeOn(this.world.center, _v.set(3.5, 0, 9));
      h.yaw = Math.PI - 0.15;
      run(2.5);
      w.tgt.look.copy(h.pos);
      b.cool = 99;
      this.cam.play(1e9, (k, pos, tgt) => {
        pos.set(h.pos.x + 2.2, h.pos.y + 0.55, h.pos.z + 5.4);
        this.warden.headPos(tgt);
        tgt.sub(h.pos).multiplyScalar(0.3).add(h.pos);
        tgt.y += 0.8;
        return this.cam.aspect < 0.9 ? 80 : 62;
      });
      this.cam.cine.noBars = true;
      this.cam.cine.staged = true;
      this.cam.snap = true;
      run(0.5);
      this.hud.hint('', '', 0);
    } else if (name === 'action') {
      this.toPhase(2);
      const sh = this.world.shards[3];
      h.placeOn(sh, this.localOn(sh, 0.55));
      run(1.5);
      b.cool = 0;
      // force a slam beside the knight; he rolls away as it lands
      for (let i = 0; i < 400; i++) {
        this.tick();
        if (b.atk && b.atk.kind !== 'slam') { b.cancelAtk(); b.cool = 0; }
        if (b.atk && b.atk.kind === 'slam' && b.atk.stage === 'windup' && b.atk.t > b.atk.windup - 0.32 && !h.act) {
          const T = b.atk.target;
          const yaw = Math.atan2(h.pos.x - T.x, h.pos.z - T.z) + 0.6;
          h.act = { name: 'dodge', t: 0, dur: 0.52, yaw };
          h.yaw = yaw;
          this.onDodge(h.pos);
        }
        if (b.atk && b.atk.kind === 'slam' && b.atk.stage === 'rest') break;
      }
      // over the knight's shoulder, the fist landing beyond him
      const T = b.atk ? b.atk.target.clone() : h.pos.clone();
      const dx = h.pos.x - T.x, dz = h.pos.z - T.z, dl = Math.hypot(dx, dz) || 1;
      const ux = dx / dl, uz = dz / dl;
      const P0 = h.pos.clone();
      this.cam.play(1e9, (k, pos, tgt) => {
        pos.set(P0.x + ux * 7 + uz * 2.5, P0.y + 2.4, P0.z + uz * 7 - ux * 2.5);
        tgt.set(lerp(P0.x, T.x, 0.6), P0.y + 3.2, lerp(P0.z, T.z, 0.6));
        return this.cam.aspect < 0.9 ? 88 : 66;
      });
      this.cam.cine.noBars = true;
      this.cam.cine.staged = true;
      this.cam.snap = true;
      run(0.1);
      this.hud.hint('', '', 0);
    } else if (name === 'peak') {
      this.toPhase(3);
      run(1);
      // the knight clings to the brow, sword raised over the crown seal
      const s = w.seals[2];
      h.attach(w.B.head.idx, _v.copy(s.pos).addScaledVector(s.normal, 0.5).add(_v2.set(0, 0, 1.6)));
      b.cool = 99;
      run(0.8);
      h.act = { name: 'bigstab', t: 0.5, dur: 99, phase: 'wind', charge: 0.8, st: 0, struck: false, hold: true };
      // out in front of the brow on the sun's side: the face carved gold by the low sun under the deck, its
      // hollows black, the slate storm behind, the knight on the crown with the blade raised and glowing
      const P = this.peakP || [16, 3, -12, -3];
      this.cam.play(1e9, (k, pos, tgt) => {
        const m = w.B.head.obj.matrixWorld;
        const fx = m.elements[8], fy = m.elements[9], fz = m.elements[10];
        const fl = Math.hypot(fx, fy, fz) || 1;
        const sxv = fz / fl, szv = -fx / fl;
        pos.set(h.pos.x + (fx / fl) * P[0] + sxv * P[2], h.pos.y + (fy / fl) * P[0] + P[1], h.pos.z + (fz / fl) * P[0] + szv * P[2]);
        tgt.set(h.pos.x, h.pos.y + P[3], h.pos.z);
        return this.cam.aspect < 0.9 ? 80 : 58;
      });
      this.cam.cine.noBars = true;
      this.cam.cine.staged = true;
      this.cam.cine.noCut = true;
      this.cam.snap = true;
      run(0.15);
      this.flash.a = 0;
      this.view.flash = 0;
      this.hud.hint('', '', 0);
    } else if (name === 'reel') {
      this.reel = { t: 0, i: -1, shots: this.reelShots() };
    } else if (name.startsWith('beauty')) {
      this.stageBeauty(Number(name.slice(6)) || 1, run);
    } else if (name === 'end') {
      this.toPhase(3);
      run(0.5);
      const s = w.seals[2];
      s.hp = 0.5;
      // a believable climb for the picture: three minutes and a few perfect rolls
      this.playTime = 196;
      h.stats.perfect = 4;
      this.slain = 5;
      b.sealHit(s, 1);
      run(12.5);
    }
  }

  // The film: only the strongest moments, each a real state of play staged as it begins and shot with one
  // slow move. GAME.scene('reel') arms it; every tick advances it (the film tool steps the game), and a
  // shot sets its state up when its time comes, then warms the air's running average so the cut is clean.
  reelTick() {
    const R = this.reel;
    R.t += DT;
    const next = R.shots[R.i + 1];
    if (next && R.t >= next.at) {
      R.i++;
      this.reelBusy = true;
      R.t0 = R.t;
      next.setup();
      for (let i = 0; i < 10; i++) this.render();
      this.reelBusy = false;
    }
    const cur = R.shots[R.i];
    if (cur && cur.update) {
      this.reelBusy = true;
      cur.update(R.t - R.t0);
      this.reelBusy = false;
    }
  }

  reelShots() {
    const h = this.hero, b = this.brain, w = this.warden;
    const run = (sec) => { const n = Math.round(sec * 60); for (let i = 0; i < n; i++) this.tick(); };
    const ease = (k) => k * k * (3 - 2 * k);
    const shoot = (dur, fn, extra = {}) => {
      this.cam.play(dur, fn);
      Object.assign(this.cam.cine, { noBars: true, noCut: true, snap: true }, extra);
      this.cam.snap = true;
      this.ui.style.visibility = 'hidden';
    };
    const quiet = () => { this.hud.hint('', '', 0); this.flash.a = 0; this.view.flash = 0; };
    return [
      {
        // the reveal: the giant black against the low sun, his shafts across the air, the lens drifting in
        at: 0, setup: () => {
          this.stageScene('beauty2');
          shoot(4.6, (k, pos, tgt) => {
            const e = ease(k);
            pos.set(lerp(158, 146, e), lerp(9, 11, e), lerp(-116, -106, e));
            tgt.set(0, lerp(22, 26, e), lerp(-4, 0, e));
            return lerp(50, 46, e);
          });
          quiet();
        },
      },
      {
        // round to the sun's side: the whole giant lit gold over the sea, the towers standing behind
        at: 4.6, setup: () => {
          this.stageScene('beauty2');
          shoot(5.2, (k, pos, tgt) => {
            const e = ease(k);
            pos.set(lerp(95, 60, e), lerp(30, 25, e), lerp(540, 470, e));
            tgt.set(lerp(6, 0, e), lerp(12, 8, e), -20);
            return lerp(17.5, 16, e);
          });
          quiet();
        },
      },
      {
        // the climb: on the moss of his arm, the court and the sea of cloud far below, the bot climbing
        at: 9.8, setup: () => {
          this.stageScene('beauty3');
          this.setBot(true);
          // (the lens hangs off the arm on the knight's side and lets him climb away from it up the moss,
          // turning to keep him, the drop to the cloud sea always beside him)
          const n0 = h.bodyN.clone(), h0 = h.pos.clone(), hS = h.pos.clone();
          const t0x = n0.z, t0z = -n0.x, t0l = Math.hypot(t0x, t0z) || 1;
          const P0 = new THREE.Vector3(h0.x + n0.x * 7.5 + (t0x / t0l) * 4.5, h0.y + n0.y * 7.5 + 2.4, h0.z + n0.z * 7.5 + (t0z / t0l) * 4.5);
          shoot(2.2, (k, pos, tgt) => {
            hS.lerp(h.pos, 0.12);
            pos.copy(hS).sub(h0).multiplyScalar(0.75).add(P0);
            pos.y += ease(k) * 4.5;
            tgt.set(hS.x, hS.y + 0.4, hS.z);
            return lerp(54, 42, ease(k));
          }, { dof: 9 });
          this.cam.snap = true;
          quiet();
        },
        update: () => { b.shakeCool = Math.max(b.shakeCool, 9); },
      },
      {
        // the slam: the fist comes down beside the knight and he rolls clear through the dust
        at: 12.0, setup: () => {
          this.stageScene('none');
          this.toPhase(2);
          const sh = this.world.shards[3];
          h.placeOn(sh, this.localOn(sh, 0.55));
          run(1.2);
          b.cool = 0;
          // (on to the start of a slam's wind up; it plays out in the shot)
          for (let i = 0; i < 600; i++) {
            this.tick();
            if (b.atk && b.atk.kind !== 'slam') { b.cancelAtk(); b.cool = 0; }
            if (b.atk && b.atk.kind === 'slam' && b.atk.stage === 'windup' && b.atk.t > Math.max(0, b.atk.windup - 1.6)) break;
          }
          const T = b.atk && b.atk.target ? b.atk.target.clone() : h.pos.clone();
          const P0 = h.pos.clone();
          const dx = P0.x - T.x, dz = P0.z - T.z, dl = Math.hypot(dx, dz) || 1;
          const ux = dx / dl, uz = dz / dl;
          shoot(5.6, (k, pos, tgt) => {
            const e = ease(k);
            const d = lerp(8.2, 6.8, e);
            pos.set(P0.x + ux * d + uz * 2.5, P0.y + lerp(2.7, 2.2, e), P0.z + uz * d - ux * 2.5);
            tgt.set(lerp(P0.x, T.x, 0.6), P0.y + lerp(3.6, 3.0, e), lerp(P0.z, T.z, 0.6));
            return 64;
          }, { dof: 7 });
          quiet();
        },
        update: () => {
          if (b.atk && b.atk.kind !== 'slam' && b.atk.stage === 'windup') { b.cancelAtk(); b.cool = 99; }
          if (b.atk && b.atk.kind === 'slam' && b.atk.stage === 'windup' && b.atk.t > b.atk.windup - 0.3 && !h.act) {
            const T = b.atk.target;
            const yaw = Math.atan2(h.pos.x - T.x, h.pos.z - T.z) + 0.8;
            h.act = { name: 'dodge', t: 0, dur: 0.52, yaw };
            h.yaw = yaw;
            this.onDodge(h.pos);
            this.reel.rolled = true;
          }
          if (b.atk && b.atk.kind === 'slam' && b.atk.stage !== 'windup') b.cool = 99;
          // (the roll carries him clear: the ring that follows passes him by on film)
          if (this.reel.rolled) h.invuln = Math.max(h.invuln || 0, 0.2);
        },
      },
      {
        // the crown in the storm: sword raised over the last seal, the deck splitting with light
        at: 17.6, setup: () => {
          this.stageScene('none');
          this.toPhase(3);
          b.cool = 99;
          b.shakeCool = 99;
          run(1);
          if (b.atk) b.cancelAtk();
          const s = w.seals[2];
          h.attach(w.B.head.idx, _v.copy(s.pos).addScaledVector(s.normal, 0.5).add(_v2.set(0, 0, 1.6)));
          b.cool = 99;
          run(0.8);
          h.act = { name: 'bigstab', t: 0.5, dur: 99, phase: 'wind', charge: 0.8, st: 0, struck: false, hold: true };
          // (beside him in the crater of the crown: the blade over the last seal, blossom, horn, the storm)
          const hm = w.B.head.obj.matrixWorld;
          const fx = hm.elements[8], fz = hm.elements[10];
          const fl = Math.hypot(fx, fz) || 1;
          const ux = fx / fl, uz = fz / fl;
          const off = (r, sd, up) => new THREE.Vector3(ux * r + uz * sd, up, uz * r - ux * sd);
          const L0 = off(4.8, -4.6, 1.3), L1 = off(3.8, -3.8, 0.9);
          // (the giant holds still under him for the shot: the held breath before the blow)
          this.reelHold = true;
          shoot(7.5, (k, pos, tgt) => {
            pos.copy(L0).lerp(L1, ease(k)).add(h.pos);
            tgt.set(h.pos.x, h.pos.y + 1, h.pos.z);
            return 52;
          }, { dof: 9 });
          // (the deck splits as the shot opens; its glare passes and the low sun lights the crown)
          this.lightning();
          run(0.27);
          this.lightT = Math.min(this.lightT, 0.1);
          quiet();
        },
        update: (t) => {
          // (no shaking him off in this shot: it is the held breath before the blow)
          b.cool = 99;
          b.shakeCool = 99;
          if (b.atk) b.cancelAtk();
          if (this.reel.l1 === undefined && t > 2.6) { this.reel.l1 = 1; this.lightning(); }
          if (this.reel.l2 === undefined && t > 5.3) { this.reel.l2 = 1; this.lightning(); }
        },
      },
    ];
  }

  // Store screenshot moments: real, playable states framed by a staged lens that lets go on any input.
  stageBeauty(n, run) {
    const h = this.hero, b = this.brain, w = this.warden;
    const P = this.beautyP || null;
    const frame = (fn, fov, extra = {}) => {
      this.cam.play(1e9, (k, pos, tgt) => { fn(pos, tgt); return this.cam.aspect < 0.9 ? fov + 22 : fov; });
      Object.assign(this.cam.cine, { noBars: true, staged: true, noCut: true, snap: true }, extra);
      this.cam.snap = true;
      this.cam.fov = this.cam.aspect < 0.9 ? fov + 22 : fov;
      this.ui.style.visibility = 'hidden';
      this.beautyHud = true;
    };
    if (n === 1) {
      // scale: a low wide lens at the knight's heel, looking up past him at the giant's face
      b.cool = 99;
      h.placeOn(this.world.center, _v.set(-2.5, 0, -3));
      h.yaw = Math.PI + 0.1;
      run(1.2);
      w.tgt.look.copy(h.pos);
      run(0.6);
      const A = P || [1.5, 0.25, 3.4, 78];
      frame((pos, tgt) => {
        pos.set(h.pos.x + A[0], h.pos.y + A[1], h.pos.z + A[2]);
        w.headPos(tgt);
        tgt.y += 2;
      }, A[3]);
      run(0.3);
    } else if (n === 2) {
      // the whole giant standing in the sea of cloud, the court in its hands and the knight a speck on it
      b.cool = 99;
      h.placeOn(this.world.center, _v.set(2, 0, 10));
      h.yaw = Math.PI;
      run(1.5);
      // a long lens from far out over the sea, the low sun raking in from the left: the giant lit gold
      // down one side, the heads of the cloud sea lit on their sun sides and blue in their valleys, the
      // towers of cumulus standing up behind
      const A = P || [60, 25, 470, 0, 8, -20, 16];
      frame((pos, tgt) => { pos.set(A[0], A[1], A[2]); tgt.set(A[3], A[4], A[5]); }, A[6]);
      run(0.3);
    } else if (n === 3) {
      // the climb: clinging to the giant's arm, the court and the cloud sea far below
      this.toPhase(1);
      run(0.5);
      const a = w.anchorsDef[3];
      h.attach(w.bones.indexOf(a.bone), a.pos.clone());
      b.cool = 99;
      run(1.6);
      // out from the stone and off to one side, looking along the arm and down the drop
      const A = P || [5.5, 2, 4, 0.4, 52];
      frame((pos, tgt) => {
        const nrm = h.bodyN;
        const tx = nrm.z, tz = -nrm.x, tl = Math.hypot(tx, tz) || 1;
        pos.set(h.pos.x + nrm.x * A[0] + (tx / tl) * A[2], h.pos.y + nrm.y * A[0] + A[1], h.pos.z + nrm.z * A[0] + (tz / tl) * A[2]);
        tgt.set(h.pos.x, h.pos.y + A[3], h.pos.z);
      }, A[4], { dof: 9 });
      run(0.3);
    } else if (n === 4) {
      // the slam: the fist comes down, the knight rolls clear through the dust
      this.toPhase(2);
      const sh = this.world.shards[3];
      h.placeOn(sh, this.localOn(sh, 0.55));
      run(1.5);
      b.cool = 0;
      let T = null;
      for (let i = 0; i < 500; i++) {
        this.tick();
        if (b.atk && b.atk.kind !== 'slam') { b.cancelAtk(); b.cool = 0; }
        if (b.atk && b.atk.kind === 'slam') T = b.atk.target.clone();
        if (b.atk && b.atk.kind === 'slam' && b.atk.stage === 'windup' && b.atk.t > b.atk.windup - 0.3 && !h.act) {
          const yaw = Math.atan2(h.pos.x - T.x, h.pos.z - T.z) + 0.9;
          h.act = { name: 'dodge', t: 0, dur: 0.52, yaw };
          h.yaw = yaw;
          this.onDodge(h.pos);
        }
        if (b.atk && b.atk.kind === 'slam' && b.atk.stage !== 'windup') { for (let j = 0; j < 9; j++) this.tick(); break; }
      }
      T = T || h.pos.clone();
      const P0 = h.pos.clone();
      const dx = P0.x - T.x, dz = P0.z - T.z, dl = Math.hypot(dx, dz) || 1;
      const ux = dx / dl, uz = dz / dl;
      const A = P || [6.5, 1.6, -3.5, 2.6, 58];
      frame((pos, tgt) => {
        pos.set(P0.x + ux * A[0] - uz * A[2], P0.y + A[1], P0.z + uz * A[0] + ux * A[2]);
        tgt.set(lerp(P0.x, T.x, 0.45), P0.y + A[3], lerp(P0.z, T.z, 0.45));
      }, A[4], { dof: 6 });
    } else if (n === 5) {
      // the storm crown: sword raised over the last seal while lightning splits the deck
      this.toPhase(3);
      run(1);
      const s = w.seals[2];
      h.attach(w.B.head.idx, _v.copy(s.pos).addScaledVector(s.normal, 0.5).add(_v2.set(0, 0, 1.6)));
      b.cool = 99;
      run(0.8);
      h.act = { name: 'bigstab', t: 0.5, dur: 99, phase: 'wind', charge: 0.8, st: 0, struck: false, hold: true };
      // beside him in the crater of the crown: the blade going into the last seal, blossom, horn, the storm beyond
      const A = P || [3.8, 0.9, -3.8, 0, 1, 52];
      frame((pos, tgt) => {
        const m = w.B.head.obj.matrixWorld;
        const fx = m.elements[8], fz = m.elements[10];
        const fl = Math.hypot(fx, fz) || 1;
        const ux = fx / fl, uz = fz / fl;
        pos.set(h.pos.x + ux * A[0] + uz * A[2], h.pos.y + A[1], h.pos.z + uz * A[0] - ux * A[2]);
        tgt.set(h.pos.x + ux * A[3], h.pos.y + A[4], h.pos.z + uz * A[3]);
      }, A[5], { dof: 9 });
      run(0.2);
      this.lightning();
      // (the strike's glare has nearly gone: the deck still flickers, the low sun lights the crown)
      run(0.27);
      this.lightT = Math.min(this.lightT, 0.1);
      this.flash.a = 0;
      this.view.flash = 0;
    } else if (n === 6) {
      // the Warden sleeps: it bows over the court and blooms; petals ride the last light
      this.toPhase(3);
      run(0.5);
      const s = w.seals[2];
      s.hp = 0.5;
      this.playTime = 196;
      b.sealHit(s, 1);
      run(5.5);
      const A = P || [5, 2.2, 12, 0, 8, -30, 55];
      frame((pos, tgt) => { pos.set(h.pos.x + A[0], h.pos.y + A[1], h.pos.z + A[2]); tgt.set(A[3], h.pos.y + A[4], A[5]); }, A[6]);
      run(0.4);
    }
    this.hud.hint('', '', 0);
  }

  localOn(plat, f) {
    // a point part way between the platform's middle and its rim, in its frame
    let cx = 0, cz = 0;
    const n = plat.poly.length / 2;
    for (let i = 0; i < n; i++) { cx += plat.poly[i * 2]; cz += plat.poly[i * 2 + 1]; }
    return new THREE.Vector3(cx / n, 0, cz / n);
  }

  toPhase(n) {
    const b = this.brain, w = this.warden, h = this.hero;
    if (n >= 2) {
      w.seals[0].broken = true;
      w.seals[0].hp = 0;
      this.world.setMode('broken');
      this.world.arrangeT = 1;
      b.orbitAng = Math.PI;
      b.phase = 2;
      b.setState('p2');
      w.seals[0].active = false;
      w.seals[1].active = true;
      b.setHandsDown(true);
      w.tgt.rootYaw = 0;
      w.yaw = 0;
      w.tgt.rootPos.set(0, -13, -47);
      w.rootSpring.set(w.tgt.rootPos);
      for (let i = 0; i < 2; i++) w.handS[i].set(w.tgt.hands[i].pos);
      this.world.update(0, this.time);
      this.audio.setMusic(3);
    }
    if (n >= 3) {
      w.seals[1].broken = true;
      w.seals[1].hp = 0;
      w.seals[1].active = false;
      w.seals[2].active = true;
      b.stormTarget = 1;
      b.storm = 1;
      this.world.sinkT = 1;
      this.world.setMode('lifted');
      this.world.arrangeT = 1;
      b.phase = 3;
      b.setState('p3');
      const c = this.world.center;
      c.held = true;
      b.held = { plat: c };
      b.holdPos.set(0, 12, -17);
      c.pos.copy(b.holdPos);
      c.updateMatrix();
      c.savePrev();
      w.tgt.rootPos.set(0, -11, -45);
      w.rootSpring.set(w.tgt.rootPos);
      for (const p of this.world.shards) if (p !== c) p.alive = false;
      b.updateHeld(1);
      for (let i = 0; i < 2; i++) w.handS[i].set(w.tgt.hands[i].pos);
      h.placeOn(c, _v.set(0, 0, 3));
      this.audio.setMusic(4);
    }
  }
}
