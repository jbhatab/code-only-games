// The WebGL side: renderer, camera framing for every screen shape, frame composition, the stain
// map passes, automatic render scale and draw statistics.

import * as THREE from 'three';
import { makeNoiseTexture } from './noise.js';
import { StrokeBatch, makeStrokeMaterial } from './strokes.js';
import { InkBody, drawFighterStrokes } from './inkbody.js';
import { makeBackdrop, SplatSet, STAIN_RECT } from './paper.js';
import { buildStage } from './stage.js';
import { drawArc } from './fx.js';
import { clamp, lerp } from '../util.js';

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
    r.info.autoReset = false;
    r.setClearColor(0xeee4cf, 1);
    this.r = r;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.phone = coarse || Math.min(window.innerWidth, window.innerHeight) < 560;
    this.maxDpr = this.phone ? 1.5 : 2;
    this.scale = 1;
    this.noise = makeNoiseTexture();
    const sw = this.phone ? 1024 : 2048, sh = this.phone ? 512 : 1024;
    this.stainRT = new THREE.WebGLRenderTarget(sw, sh, { depthBuffer: false, stencilBuffer: false, type: THREE.UnsignedByteType });
    this.stainRT.texture.minFilter = THREE.LinearFilter;
    this.stainRT.texture.generateMipmaps = false;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-4, 4, 3, -1, -10, 10);
    this.backdrop = makeBackdrop(this.noise, this.stainRT.texture);
    this.scene.add(this.backdrop);
    this.back = new StrokeBatch(9000, makeStrokeMaterial(this.noise));
    this.front = new StrokeBatch(16000, makeStrokeMaterial(this.noise));
    this.back.mesh.renderOrder = 0;
    this.front.mesh.renderOrder = 5;
    this.scene.add(this.back.mesh, this.front.mesh);
    this.bodies = [];
    for (let i = 0; i < 3; i++) {
      const b = new InkBody(this.noise, 1.7 + i * 2.3);
      b.mesh.renderOrder = 1 + i;
      b.mesh.visible = false;
      this.bodies.push(b);
      this.scene.add(b.mesh);
    }
    this.splats = new SplatSet(this.noise, 320, false);
    this.splats.mesh.renderOrder = 6;
    this.scene.add(this.splats.mesh);
    // stain map passes
    this.stainScene = new THREE.Scene();
    const [x0, y0, x1, y1] = STAIN_RECT;
    this.stainCam = new THREE.OrthographicCamera(x0, x1, y1, y0, -10, 10);
    this.commitSplats = new SplatSet(this.noise, 420, true);
    this.commitStrokes = new StrokeBatch(4000, makeStrokeMaterial(this.noise, 0, true));
    this.stainScene.add(this.commitSplats.mesh, this.commitStrokes.mesh);
    this.stages = {};
    this.stageId = -1;
    this.camState = { x: 0, y: 1, wpp: 0.01, init: false };
    this.w = 1; this.h = 1;
    this.calls = 0; this.tris = 0;
    this.clearStains();
  }

  setStage(id) {
    if (id === this.stageId) return;
    if (this.stage) { this.scene.remove(this.stage.mid.mesh, this.stage.near.mesh); }
    if (!this.stages[id]) this.stages[id] = buildStage(this.noise, id);
    this.stage = this.stages[id];
    this.stage.mid.mesh.renderOrder = -5;
    this.stage.near.mesh.renderOrder = -4;
    this.scene.add(this.stage.mid.mesh, this.stage.near.mesh);
    this.stageId = id;
    this.backdrop.material.uniforms.uStage.value = id;
  }

  clearStains() {
    const r = this.r;
    r.setRenderTarget(this.stainRT);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setRenderTarget(null);
    r.setClearColor(0xeee4cf, 1);
  }

  resize(w, h) {
    this.w = w; this.h = h;
    this.r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.maxDpr) * this.scale);
    this.r.setSize(w, h, false);
  }

  setScale(s) {
    s = clamp(s, 0.5, 1);
    if (Math.abs(s - this.scale) < 0.01) return;
    this.scale = s;
    this.resize(this.w, this.h);
  }

  // Where the fighters live on screen, for each shape.
  layout() {
    const w = this.w, h = this.h;
    const portrait = w / h < 0.9;
    const safeTop = this.safe ? this.safe.top : 0;
    if (portrait) {
      const top = 96 + safeTop;
      const bottom = h * 0.6;
      return { portrait, top, bottom, w, h };
    }
    const top = (h < 500 ? 58 : 82) + safeTop;
    const bottom = h * (h < 500 ? 0.94 : 0.9);
    return { portrait, top, bottom, w, h };
  }

  // Frame the world: cx, center between fighters; sep, distance between them.
  frameCamera(cx, sep, opts = {}) {
    const L = this.layout();
    const bandH = Math.max(80, L.bottom - L.top);
    const low = -0.32, high = opts.high ?? 2.7;
    const span = clamp(sep + (L.portrait ? 2.3 : 2.7), L.portrait ? 4.0 : 4.6, 8.0);
    let wpp = Math.max(span / L.w, (high - low) / bandH);
    if (opts.zoom) wpp *= opts.zoom;
    const c = this.camState;
    if (!c.init || opts.snap || !(c.wpp > 0) || !Number.isFinite(c.x)) { c.x = cx; c.wpp = wpp; c.init = true; }
    const k = opts.smooth ?? 0.12;
    c.x = lerp(c.x, cx, k);
    c.wpp = lerp(c.wpp, wpp, Math.min(1, k));
    const halfW = (L.w / 2) * c.wpp;
    const maxX = 8.2 - halfW;
    if (maxX > 0) c.x = clamp(c.x, -maxX, maxX); else c.x = 0;
    const cy = low + (L.bottom - L.h / 2) * c.wpp;
    c.y = cy;
    return c;
  }

  applyCamera(c, shake, punch, t) {
    const wpp = c.wpp * (1 - punch);
    const halfW = (this.w / 2) * wpp, halfH = (this.h / 2) * wpp;
    const sx = shake ? (Math.sin(t * 91.7) + Math.sin(t * 53.1)) * 0.5 * shake : 0;
    const sy = shake ? (Math.sin(t * 77.3 + 1) + Math.sin(t * 41.9)) * 0.5 * shake : 0;
    const x = c.x + sx, y = c.y + sy + (c.wpp - wpp) * (this.layout().bottom - this.h / 2) * 0;
    const cam = this.cam;
    cam.left = x - halfW; cam.right = x + halfW; cam.top = y + halfH; cam.bottom = y - halfH;
    cam.updateProjectionMatrix();
    this.backdrop.material.uniforms.uCam.value.set(x, y, halfW, halfH);
    this.px = wpp / Math.min(window.devicePixelRatio || 1, this.maxDpr) / this.scale;
    this.wpp = wpp;
    this.camX = x;
    if (this.stage) this.stage.mid.mesh.material.uniforms.uCamX.value = x;
    return { x, y, halfW, halfH, wpp };
  }

  // world to CSS pixel
  toScreen(x, y) {
    const cam = this.cam;
    return [((x - cam.left) / (cam.right - cam.left)) * this.w, ((cam.top - y) / (cam.top - cam.bottom)) * this.h];
  }

  commitStains(fx) {
    if (fx.clearStains) { this.clearStains(); fx.clearStains = false; }
    if (!fx.commits.length && !fx.strokeCommits.length) return;
    const cs = this.commitSplats;
    cs.begin();
    // stains dry lighter than the wet splash
    for (const c of fx.commits) cs.push(c.x, c.y, c.size, c.rot, c.grow ?? 1, c.seed, c.red, c.kind, c.stretch, (c.stainAlpha ?? 0.7) * 0.75);
    cs.end();
    const st = this.commitStrokes;
    st.begin();
    for (const s of fx.strokeCommits) {
      if (s.swath) drawArc(st, s.inner, s.outer, s.n, { seed: s.seed, dens: s.dens, red: s.red, dry: 0.5 });
      else st.ribbon(s.pts, s.n, s.w, { seed: s.seed, dens: s.dens, red: s.red, dry: 0.3, wet: 0.7 });
    }
    st.end();
    fx.commits.length = 0;
    fx.strokeCommits.length = 0;
    const r = this.r;
    r.setRenderTarget(this.stainRT);
    r.autoClear = false;
    r.render(this.stainScene, this.stainCam);
    r.autoClear = true;
    r.setRenderTarget(null);
  }

  // Draw a list of fighters plus effects. o: { fighters, playerSide, fx, match, time, tones }
  draw(o) {
    const r = this.r;
    r.info.reset();
    this.commitStains(o.fx);
    const u = this.backdrop.material.uniforms;
    u.uTime.value = o.time;
    u.uFlood.value = o.fx.flood;
    u.uFreeze.value = o.fx.freeze;
    const fs = o.fighters;
    if (this.stageId === 3 && o.redSide >= 0 && fs[o.redSide]) {
      const tx = fs[o.redSide].x - this.camState.x * 0.15;
      u.uSunX.value += (tx - u.uSunX.value) * 0.12;
    }
    u.uShadow.value.set(fs[0] ? fs[0].body.J.pelvis.x : -99, fs[1] ? fs[1].body.J.pelvis.x : 99, fs[0] ? 0.42 + fs[0].def.half : 0.5, fs[1] ? 0.42 + fs[1].def.half : 0.5);
    u.uShadowA.value.set(fs[0] ? clamp(1 - fs[0].y * 1.2, 0, 1) * (1 - fs[0].body.dissolve) : 0, fs[1] ? clamp(1 - fs[1].y * 1.2, 0, 1) * (1 - fs[1].body.dissolve) : 0);
    const dry = o.fx.freeze * 0.6;
    this.back.mesh.material.uniforms.uDry.value = dry;
    this.front.mesh.material.uniforms.uDry.value = dry;
    this.back.begin(); this.front.begin(); this.splats.begin();
    for (let i = 0; i < 3; i++) {
      const b = this.bodies[i];
      const p = fs[i];
      if (!p) { b.mesh.visible = false; continue; }
      b.mesh.visible = true;
      const tone = o.tones ? o.tones[i] : 1;
      b.update(p, { px: this.px, time: o.time, tone });
      drawFighterStrokes(p, this.back, this.front, { isPlayer: o.redSide === i || (o.redAll && true), tone });
    }
    o.fx.draw(this.front, this.splats, o.match, o.time);
    this.back.end(); this.front.end(); this.splats.end();
    r.render(this.scene, this.cam);
    this.calls = r.info.render.calls;
    this.tris = r.info.render.triangles;
  }

  // Compile every shader before play so nothing hitches.
  warm() {
    for (let i = 0; i < 4; i++) if (!this.stages[i]) this.stages[i] = buildStage(this.noise, i);
    for (const k in this.stages) {
      const s = this.stages[k];
      this.scene.add(s.mid.mesh, s.near.mesh);
    }
    for (const b of this.bodies) b.mesh.visible = true;
    this.r.compile(this.scene, this.cam);
    this.r.compile(this.stainScene, this.stainCam);
    for (const k in this.stages) {
      const s = this.stages[k];
      this.scene.remove(s.mid.mesh, s.near.mesh);
    }
    for (const b of this.bodies) b.mesh.visible = false;
    if (this.stage) this.scene.add(this.stage.mid.mesh, this.stage.near.mesh);
  }
}
