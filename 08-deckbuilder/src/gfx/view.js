// Everything drawn with WebGL: the cathedral, the window and its light, the glass enemies, the panes in hand,
// particles, in-scene labels, the map and the other rooms. Reads the game; never changes it.

import * as THREE from 'three';
import { glassMaterial, bgMaterial, beamMaterial, dustMaterial, labelMaterial, shadowMaterial, scrimMaterial } from './shaders.js';
import { TexCache, LightCanvas, Label, uvRectFor, dataTex } from './textures.js';
import { Shards, Glows, hexRgb } from './fx.js';
import { handSlots, enemyRects, inRect } from '../sim/layout.js';
import { mapNodePositions, mapArea, rewardLayout, shopLayout, eventLayout, restLayout, deckGrid } from '../sim/game.js';
import { cardStats, CARDS } from '../data/cards.js';
import { GLASS, BLENDS } from '../data/colors.js';
import { ENEMIES } from '../data/enemies.js';
import { ENEMY_ART } from '../art/enemyart.js';
import { iconPath } from '../art/icons.js';
import { makeRose, makeNodeAtlas, makeMapGlass, makeVignette, NODE_ORDER } from '../art/miscart.js';
import { FACE_W, FACE_H } from '../art/cardart.js';
import { clamp, lerp, easeOut, easeInOut, easeBack, damp } from '../util/math.js';

const FLIGHT = 0.2;
const PLANE = new THREE.PlaneGeometry(1, 1);
const FONT = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const BLEND_ICON = { ember: 'flame', violet: 'crack', briar: 'ivy', halo: 'ward', tide: 'heart', bloom: 'draw' };

function mesh(mat, order) {
  const m = new THREE.Mesh(PLANE, mat);
  m.frustumCulled = false;
  m.renderOrder = order || 0;
  m.visible = false;
  return m;
}

// ---------------------------------------------------------------- one card on screen
class CardView {
  constructor(view) {
    this.v = view;
    this.mat = glassMaterial(null, { light: 1.06, sheen: 0.55, bump: 1.4 });
    this.mat.uniforms.uvRect.value.set(0, 1, 1, 0);
    this.mesh = mesh(this.mat, 11);
    this.shadowMat = shadowMaterial(0.32);
    this.shadow = mesh(this.shadowMat, 10.5);
    view.scene.add(this.shadow, this.mesh);
    this.reset();
  }
  reset() {
    this.uid = null; this.inst = null; this.key = '';
    this.x = 0; this.y = 0; this.s = 1; this.rot = 0; this.a = 0;
    this.vs = 0; this.vx = 0; this.vy = 0;
    this.tx = 0; this.ty = 0;
    this.tiltX = { x: 0, v: 0 }; this.tiltY = { x: 0, v: 0 };
    this.mode = 'hand'; this.used = false; this.leaveT = 0; this.lift = 0;
    this.mesh.visible = false; this.shadow.visible = false;
  }
  setFace(tex) { if (this.mat.uniforms.map.value !== tex) this.mat.uniforms.map.value = tex; }
  draw(w, h, order, light, desat, z) {
    const m = this.mesh;
    m.visible = this.a > 0.01;
    this.shadow.visible = m.visible && this.lift > 0.02;
    if (!m.visible) return;
    m.position.set(this.x, -this.y, z || 0);
    m.scale.set(w * this.s, h * this.s, 1);
    m.rotation.set(this.tiltX.x, this.tiltY.x, -this.rot);
    m.renderOrder = order;
    const u = this.mat.uniforms;
    u.opacity.value = this.a;
    u.light.value = light;
    u.desat.value = desat || 0;
    u.tilt.value.set(this.tiltY.x * 0.8 + this.rot * 0.5, -this.tiltX.x * 0.8);
    const sh = this.shadow;
    const lift = this.lift;
    sh.position.set(this.x + 8 * lift, -(this.y + 16 * lift), 0);
    sh.scale.set(w * this.s * (1.02 + 0.1 * lift), h * this.s * (1.02 + 0.1 * lift), 1);
    sh.rotation.set(0, 0, -this.rot);
    sh.renderOrder = order - 0.05;
    this.shadowMat.uniforms.opacity.value = 0.55 * lift * this.a;
  }
}

// ---------------------------------------------------------------- one glass enemy
class EnemyView {
  constructor(view, e) {
    this.v = view;
    this.uid = e.uid;
    this.slot = e.slot;
    this.id = e.id;
    const variant = e.id === 'choir' ? e.slot % 3 : 0;
    this.parts = view.tex.enemy(e.id, variant).map(({ part, tex, glass }) => {
      const mat = glassMaterial(tex, { light: 1.12, sheen: 0.22, bump: 2.6 });
      mat.uniforms.uvRect.value.set(0, 1, 1, 0);
      mat.uniforms.seed.value = Math.random() * 10;
      const m = mesh(mat, 3 + part.z * 0.01);
      view.scene.add(m);
      return { part, mesh: m, mat, glass };
    });
    this.shadowMat = shadowMaterial(0.5);
    this.shadow = mesh(this.shadowMat, 1);
    view.scene.add(this.shadow);
    this.hp = view.makeLabel(9);
    this.intent = view.makeLabel(9.2);
    this.x = null; this.y = 0; this.w = 0; this.h = 0;
    this.born = view.anim;
    this.hurtT = -9; this.lungeT = -9; this.flashT = -9; this.deathT = -1; this.buffT = -9;
    this.shakeAmp = 0;
    this.disp = { hp: e.hp, maxHp: e.maxHp, ward: e.ward };
    this.intentShown = true;
    this.irisColor = new THREE.Color(1, 1, 1);
    this.irisTarget = new THREE.Color(1, 1, 1);
    this.dead = false;
    this.lookX = 0; this.lookY = 0;
  }
  dispose() {
    for (const p of this.parts) { this.v.scene.remove(p.mesh); p.mat.dispose(); }
    this.v.scene.remove(this.shadow);
    this.v.freeLabel(this.hp);
    this.v.freeLabel(this.intent);
  }
}

export class View {
  constructor(renderer, game, hud, audio) {
    this.renderer = renderer;
    this.G = game;
    this.hud = hud;
    this.audio = audio;
    this.ready = false;
    this.anim = 0;
    this.disp = { php: 70, pward: 0 };
    this.noPlays = false;
    this.seamPreview = null;
    this.enemyTip = null;
    this.shake = 0;
    this.pauseT = 0;
    this.flare = 0;
    this.redFlash = 0;
  }

  // Heavy generation happens here, in steps, so the page stays responsive while loading.
  async init(progress) {
    const G = this.G;
    this.tex = new TexCache(this.renderer);
    const step = async (f) => { if (progress) progress(f); await new Promise((r) => setTimeout(r, 0)); };
    await step(0.05);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 20000);
    this.light = new LightCanvas();
    this.bgMat = bgMaterial(this.tex.noise, this.light.tex);
    this.bg = mesh(this.bgMat, 0); this.bg.visible = true;
    this.beamMat = beamMaterial(this.tex.noise, this.light.tex);
    this.beams = mesh(this.beamMat, 2); this.beams.visible = true;
    // dust
    const N = 240;
    const dg = new THREE.BufferGeometry();
    const seeds = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) seeds[i] = Math.random();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 3), 3));
    dg.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 4));
    this.dustMat = dustMaterial(this.light.tex);
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 4.6;
    this.scene.add(this.bg, this.beams, this.dust);
    // window panes
    this.panes = [];
    for (let i = 0; i < 10; i++) {
      const mat = glassMaterial(null, { light: 1.3, sheen: 0.25, bump: 2.0 });
      mat.uniforms.uvRect.value.set(0, 1, 1, 0);
      const m = mesh(mat, 6);
      this.scene.add(m);
      this.panes.push({ mesh: m, mat, id: null });
    }
    this.ghost = { mat: glassMaterial(null, { light: 1.2, sheen: 0.3 }) };
    this.ghost.mat.uniforms.uvRect.value.set(0, 1, 1, 0);
    this.ghost.mesh = mesh(this.ghost.mat, 6.2);
    this.scene.add(this.ghost.mesh);
    this.dispWin = [];
    this.fading = [];
    // particles
    this.shards = new Shards(360);
    this.shards.mesh.renderOrder = 7;
    this.glows = new Glows(420);
    this.glows.mesh.renderOrder = 8;
    this.scene.add(this.shards.mesh, this.glows.mesh);
    this.topGlows = new Glows(120);
    this.topGlows.mesh.renderOrder = 16;
    this.scene.add(this.topGlows.mesh);
    // labels
    this.labelPool = [];
    this.floaters = [];
    for (let i = 0; i < 18; i++) { const l = this.makeLabel(15); this.floaters.push({ l, on: false, t: 0, x: 0, y: 0, vy: 0, life: 1, s: 1 }); }
    this.plate = this.makeLabel(10);
    this.orb = this.makeLabel(10);
    this.cards = [];
    for (let i = 0; i < 26; i++) this.cards.push(new CardView(this));
    this.enemyViews = new Map();
    // big art
    await step(0.15);
    this.roseGlass = makeRose(512, false);
    this.roseTex = dataTex(this.roseGlass);
    this.roseMat = glassMaterial(this.roseTex, { light: 1.25, sheen: 0.2, bump: 2.2 });
    this.roseMat.uniforms.uvRect.value.set(0, 1, 1, 0);
    this.rose = mesh(this.roseMat, 5);
    this.scene.add(this.rose);
    this.roseCanvas = this.glassToCanvas(this.roseGlass, 64, 64);
    await step(0.3);
    this.nodeAtlas = dataTex(makeNodeAtlas(96));
    this.nodeMeshes = [];
    for (let i = 0; i < 40; i++) {
      const mat = glassMaterial(this.nodeAtlas, { light: 1.1, sheen: 0.3, bump: 2.0 });
      const m = mesh(mat, 5.5);
      this.scene.add(m);
      this.nodeMeshes.push({ mesh: m, mat });
    }
    this.mapMat = glassMaterial(null, { light: 0.95, sheen: 0.12, bump: 1.6 });
    this.mapMat.uniforms.uvRect.value.set(0, 1, 1, 0);
    this.mapMesh = mesh(this.mapMat, 5);
    this.scene.add(this.mapMesh);
    this.mapKey = '';
    this.vigMat = glassMaterial(null, { light: 1.15, sheen: 0.25, bump: 2.2 });
    this.vigMat.uniforms.uvRect.value.set(0, 1, 1, 0);
    this.vig = mesh(this.vigMat, 5);
    this.scene.add(this.vig);
    this.vigTex = new Map();
    this.scrim = mesh(scrimMaterial(), 20);
    this.scrim.visible = false;
    this.scene.add(this.scrim);
    // pre-cut the glass for all cards and enemies
    const ids = Object.keys(CARDS);
    for (let i = 0; i < ids.length; i++) {
      this.tex.faceBase(ids[i]);
      this.tex.pane(ids[i]);
      if (i % 4 === 3) await step(0.3 + 0.45 * (i / ids.length));
    }
    const eids = Object.keys(ENEMY_ART);
    for (let i = 0; i < eids.length; i++) {
      this.tex.enemy(eids[i], 0);
      if (eids[i] === 'choir') { this.tex.enemy('choir', 1); this.tex.enemy('choir', 2); }
      await step(0.75 + 0.2 * (i / eids.length));
    }
    for (const id of ['font', 'ghost', 'medallion', 'moths', 'mirror', 'bell', 'pilgrim', 'kiln', 'reliquary']) this.vigTex.set(id, dataTex(makeVignette(id, 256)));
    await step(0.97);
    this.ready = true;
  }

  glassToCanvas(glass, W, H) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const bx = glass.w / W, by = glass.h / H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = 0, gg = 0, b = 0, n = 0;
      for (let k = 0; k < 9; k++) {
        const sx = Math.min(glass.w - 1, Math.floor((x + ((k % 3) + 0.5) / 3) * bx));
        const sy = Math.min(glass.h - 1, Math.floor((y + (((k / 3) | 0) + 0.5) / 3) * by));
        const i = (sy * glass.w + sx) * 4;
        const lead = glass.data[i + 3] < 60 ? 0.1 : 1;
        r += glass.data[i] * lead; gg += glass.data[i + 1] * lead; b += glass.data[i + 2] * lead; n++;
      }
      const o = (y * W + x) * 4;
      img.data[o] = r / n; img.data[o + 1] = gg / n; img.data[o + 2] = b / n; img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  makeLabel(order) {
    let l = this.labelPool.pop();
    if (!l) { l = new Label(labelMaterial); this.scene.add(l.mesh); }
    l.mesh.renderOrder = order;
    l.mesh.visible = false;
    return l;
  }
  freeLabel(l) { l.mesh.visible = false; this.labelPool.push(l); }
  placeLabel(l, x, y, op = 1, s = 1) {
    l.mesh.visible = op > 0.01;
    l.mesh.position.set(x, -y, 1);
    l.mesh.scale.set(l.w * s, l.h * s, 1);
    l.mat.uniforms.opacity.value = op;
  }

  resize(W, H, dpr) {
    this.W = W; this.H = H; this.dpr = dpr;
    const cam = this.camera;
    cam.aspect = W / H;
    const D = H / 2 / Math.tan((cam.fov * Math.PI) / 360);
    cam.near = D * 0.2; cam.far = D * 3;
    cam.position.set(W / 2, -H / 2, D);
    cam.lookAt(W / 2, -H / 2, 0);
    cam.updateProjectionMatrix();
    this.D = D;
    this.bgMat.uniforms.res.value.set(W, H);
    this.beamMat.uniforms.res.value.set(W, H);
    this.dustMat.uniforms.res.value.set(W, H);
    this.dustMat.uniforms.dpr.value = dpr;
    this.mapKey = '';
  }

  // ================================================================ per frame
  // Advance the picture by dt; clock is the game time being shown. draw=false only updates.
  render(dt, clock, draw = true) {
    const G = this.G, L = G.layout;
    if (!this.ready) return;
    this.clock = clock === undefined ? G.time : clock;
    if (this.W !== L.W || this.H !== L.H) this.resize(L.W, L.H, this.dpr || 1);
    let adt = dt;
    if (this.pauseT > 0) { this.pauseT -= dt; adt = dt * 0.08; }
    this.anim += adt;
    this.adt = adt;
    this.processFx();
    const scr = G.screen;
    // shared background setup
    const bu = this.bgMat.uniforms;
    bu.time.value = this.anim;
    bu.u.value = L.u;
    this.beamMat.uniforms.time.value = this.anim;
    this.beamMat.uniforms.u.value = L.u;
    this.dustMat.uniforms.time.value = this.anim;
    this.dustMat.uniforms.u.value = L.u;
    this.frameNo = (this.frameNo || 0) + 1;
    this.hideAll();
    let dim = 1, lightAmt = 1;
    if (scr === 'title' || scr === 'over') this.drawTitle(scr === 'over');
    else {
      this.setLancet(L.lancet, L.horizon, L.enemyArea.y + L.enemyArea.h);
      if (scr === 'combat' && G.combat) this.drawCombat();
      else {
        this.lightFromWindow([]);
        dim = 0.5; lightAmt = 0.6;
        if (scr === 'map') this.drawMap();
        else if (scr === 'reward') this.drawReward();
        else if (scr === 'shop') this.drawShop();
        else if (scr === 'event') this.drawVignette(G.event ? G.event.def.art : 'font', eventLayout(L, 2).art);
        else if (scr === 'rest') { const rl = restLayout(L); const s = Math.min(L.W * 0.5, L.H * 0.3); this.drawVignette('kiln', { x: rl.art.x - s / 2, y: rl.art.y - s / 2, w: s, h: s }); }
        else if (scr === 'treasure') { const rl = restLayout(L); const s = Math.min(L.W * 0.5, L.H * 0.3); this.drawVignette('reliquary', { x: rl.art.x - s / 2, y: rl.art.y - s / 2, w: s, h: s }); }
      }
    }
    if (G.overlay && G.overlay.kind === 'deck') this.drawDeck();
    this.sweepDisplays();
    bu.dim.value = damp(bu.dim.value, dim, 6, dt);
    bu.lightAmt.value = damp(bu.lightAmt.value, lightAmt, 4, dt);
    this.flare = Math.max(0, this.flare - dt * 2.5);
    bu.flare.value = this.flare;
    this.drawFloaters(adt);
    this.shards.update(adt);
    this.glows.update(adt);
    this.topGlows.update(adt);
    // camera shake
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sk = this.shake * this.shake * 14 * L.u;
    const cam = this.camera;
    cam.position.x = L.W / 2 + Math.sin(this.anim * 61) * sk;
    cam.position.y = -L.H / 2 + Math.cos(this.anim * 47) * sk;
    if (draw) this.renderer.render(this.scene, this.camera);
  }

  hideAll() {
    const inCombat = this.G.screen === 'combat' && this.G.combat;
    for (const c of this.cards) {
      if (c.used && !inCombat && c.mode !== 'display') c.used = false;
      if (!c.used) { c.mesh.visible = false; c.shadow.visible = false; }
    }
    if (!inCombat && this.enemyViews.size) { for (const v of this.enemyViews.values()) v.dispose(); this.enemyViews.clear(); }
    if (!inCombat) this.dispWin = [];
    for (const n of this.nodeMeshes) n.mesh.visible = false;
    this.rose.visible = false; this.mapMesh.visible = false; this.vig.visible = false; this.scrim.visible = false;
    this.ghost.mesh.visible = false;
    for (const p of this.panes) p.mesh.visible = false;
    this.plate.mesh.visible = false; this.orb.mesh.visible = false;
    this.seamPreview = null;
  }

  setLancet(lan, horizon, floorY) {
    const bu = this.bgMat.uniforms;
    bu.lancet.value.set(lan.x, lan.y, lan.w, lan.h);
    for (let i = 0; i < 5; i++) { const s = lan.slots[i]; bu.slots.value[i].set(s.x, s.y, s.w, s.h); }
    bu.horizon.value = horizon;
    bu.floorY.value = floorY;
    const be = this.beamMat.uniforms;
    be.lancet.value.set(lan.x, lan.y, lan.w, lan.h);
    be.horizon.value = horizon;
    be.floorY.value = floorY;
    this.dustMat.uniforms.lancet.value.set(lan.x, lan.y, lan.w, lan.h);
    this.dustMat.uniforms.floorY.value = floorY;
  }

  lightFromWindow(list, flash = 0) {
    const sun = 0.85 + 0.15 * Math.sin(this.anim * 0.4);
    this.light.draw(list, sun, (id) => this.tex.paneCanvas(id), flash);
    // average color for the room's bounce light
    let r = 0, g = 0, b = 0, n = 0;
    for (const p of list) {
      if (!p) continue;
      const c = GLASS[CARDS[p.id].color];
      const rgb = hexRgb(c.base);
      const a = p.a === undefined ? 1 : p.a;
      r += rgb[0] * a; g += rgb[1] * a; b += rgb[2] * a; n++;
    }
    const k = n ? 1 / Math.max(2, n) : 0;
    const av = this.bgMat.uniforms.avgLight.value;
    av.setRGB(damp(av.r, r * k, 5, this.adt || 0.016), damp(av.g, g * k, 5, this.adt || 0.016), damp(av.b, b * k, 5, this.adt || 0.016));
  }

  // ================================================================ fx events
  processFx() {
    const G = this.G;
    const q = G.fxq;
    for (let i = 0; i < q.length; i++) {
      const ev = q[i];
      if (ev.done || ev.at > this.clock) continue;
      ev.done = true;
      // events left over from frames that were simulated but never drawn only update what is shown
      if (this.clock - ev.at > 0.6) { this.staleFx(ev); continue; }
      try { this.onFx(ev); } catch (e) { console.warn('fx', ev.t, e); }
    }
    // prune finished events now and then
    if (q.length > 200) {
      let w = 0;
      for (let i = 0; i < q.length; i++) if (!q[i].done || this.clock - q[i].at < 1.5) q[w++] = q[i];
      q.length = w;
    }
  }

  staleFx(ev) {
    const G = this.G;
    switch (ev.t) {
      case 'combatStart':
        this.dispWin = []; this.fading = [];
        for (const v of this.enemyViews.values()) v.dispose();
        this.enemyViews.clear();
        if (G.combat) { this.disp.php = G.combat.player.hp; this.disp.pward = G.combat.player.ward; }
        break;
      case 'pane': this.dispWin[ev.slot] = { id: ev.id, color: ev.color, appear: ev.at + FLIGHT, uid: ev.uid, at: ev.at, landed: true }; break;
      case 'clearWindow': this.dispWin = []; break;
      case 'hit': case 'ward': case 'heal':
        if (ev.who === 'p') { if (ev.hp !== undefined) this.disp.php = ev.hp; if (ev.ward !== undefined) this.disp.pward = ev.ward; }
        else { const c = this.enemyCenter(ev.idx); if (c.view) { if (ev.hp !== undefined) c.view.disp.hp = ev.hp; if (ev.ward !== undefined) c.view.disp.ward = ev.ward; } }
        break;
      case 'die': { const c = this.enemyCenter(ev.idx); if (c.view) { c.view.dead = true; c.view.deathT = this.anim - 1; } break; }
      case 'mute': this.audio.setMuted(G.muted); break;
      case 'screen': this.audio.setMood(ev.screen); if (ev.screen !== 'combat') { this.shards.clear(); for (const f of this.floaters) f.on = false; } break;
    }
  }

  enemyCenter(idx, fy = 0.5) {
    const G = this.G;
    const c = G.combat;
    if (!c) return { x: G.layout.W / 2, y: G.layout.H / 2 };
    const e = c.enemies[idx];
    if (!e) return { x: G.layout.W / 2, y: G.layout.H * 0.4 };
    const ev = this.enemyViews.get(e.uid);
    if (ev && ev.x !== null) return { x: ev.x + ev.w / 2, y: ev.y + ev.h * fy, w: ev.w, h: ev.h, view: ev };
    return { x: G.layout.W / 2, y: G.layout.H * 0.4 };
  }
  playerPoint() { const L = this.G.layout; return { x: L.plate.x + L.plate.w / 2, y: L.plate.y + L.plate.h / 2 }; }
  slotCenter(i) { const s = this.G.layout.lancet.slots[Math.min(4, Math.max(0, i))]; return { x: s.x + s.w / 2, y: s.y + s.h / 2, s }; }

  onFx(ev) {
    const G = this.G, L = G.layout, A = this.audio, u = L.u;
    switch (ev.t) {
      case 'screen':
        if (ev.screen !== 'combat') { this.shards.clear(); for (const f of this.floaters) f.on = false; }
        if (ev.screen === 'over') A.play(ev.won ? 'victory' : 'defeat');
        else A.play('whoosh');
        A.setMood(ev.screen);
        break;
      case 'combatStart':
        this.dispWin = []; this.fading = [];
        this.disp.php = G.combat ? G.combat.player.hp : this.disp.php;
        this.disp.pward = 0;
        for (const v of this.enemyViews.values()) v.dispose();
        this.enemyViews.clear();
        this.shards.clear();
        this.hud.showBanner(ev.boss ? 'The Rose Eye' : ev.elite ? 'Elite Window' : 'Floor ' + G.run.floor, 1.2);
        A.setMood(ev.boss ? 'boss' : 'combat');
        A.play(ev.boss ? 'bossIntro' : 'fightIntro');
        break;
      case 'turn':
        if (ev.who === 'p') {
          A.play('turn');
          { const o = L.orb; this.topGlows.spawn({ x: o.x, y: o.y, s: o.r * 2, gs: 260 * u, c: [1, 0.85, 0.45], a: 1, life: 0.6, kind: 1 }); this.topGlows.spawn({ x: o.x, y: o.y, s: o.r * 3.2, c: [1, 0.8, 0.4], a: 0.7, life: 0.5, kind: 0 }); }
          for (const v of this.enemyViews.values()) v.intentShown = true;
        }
        break;
      case 'pane': {
        this.dispWin[ev.slot] = { id: ev.id, color: ev.color, appear: ev.at + FLIGHT, uid: ev.uid, at: ev.at };
        A.play('fling');
        break;
      }
      case 'seam': {
        const s = this.slotCenter(ev.slot);
        const x = s.s.x - L.lancet.gap / 2;
        const rgb = hexRgb(ev.color);
        if (ev.kind === 'blend') {
          for (let k = 0; k < 3; k++) this.glows.spawn({ x, y: s.y, s: s.s.h * 1.2, w: 0.18, c: rgb, a: 1.2, life: 0.55, kind: 0, delay: k * 0.04 });
          this.glows.spawn({ x, y: s.y, s: 30 * u, gs: 260 * u, c: rgb, a: 1, life: 0.45, kind: 1 });
          for (let k = 0; k < 14; k++) this.glows.spawn({ x, y: s.y + (Math.random() - 0.5) * s.s.h, vx: (Math.random() - 0.5) * 300, vy: (Math.random() - 0.5) * 300, s: 10 * u, c: rgb, a: 1, life: 0.5, kind: 2, drag: 3 });
          const b = Object.values(BLENDS).find((q) => q.id === ev.blend);
          this.floatText(b ? b.name + '!' : 'Blend', x, s.s.y + s.s.h + 18 * u, ev.color, 1.0, 22);
          A.play('blend', { blend: ev.blend });
        } else if (ev.kind === 'deepen') {
          this.glows.spawn({ x: s.x, y: s.y, s: s.s.h * 1.3, w: 0.7, c: rgb, a: 0.9, life: 0.5, kind: 0 });
          this.glows.spawn({ x, y: s.y, s: s.s.h * 1.1, w: 0.14, c: rgb, a: 1, life: 0.45, kind: 0 });
          this.floatText('Deepen', s.x, s.s.y + s.s.h + 18 * u, ev.color, 0.9, 20);
          A.play('deepen', { color: G.combat ? null : null, c: ev.color });
        } else if (ev.kind === 'soot') {
          for (let k = 0; k < 10; k++) this.glows.spawn({ x, y: s.y, vx: (Math.random() - 0.5) * 80, vy: -40 - Math.random() * 60, s: 26 * u, c: [0.05, 0.04, 0.05], a: 1, life: 0.9, kind: 0 });
          this.floatText('Smothered', s.x, s.s.y + s.s.h + 18 * u, '#9a9090', 0.9, 18);
          A.play('soot');
        }
        break;
      }
      case 'blend': this.blendFx(ev); break;
      case 'hit': {
        if (ev.who === 'e') {
          const c = this.enemyCenter(ev.idx, 0.45);
          const v = c.view;
          if (v) {
            v.disp.hp = ev.hp; v.disp.ward = ev.ward;
            if (ev.amount > 0) {
              v.hurtT = this.anim; v.flashT = this.anim; v.shakeAmp = Math.min(1, 0.35 + ev.amount / 20);
              v.crackAt = [0.3 + Math.random() * 0.4, 0.3 + Math.random() * 0.4];
            }
          }
          const big = ev.amount >= 12;
          if (ev.amount > 0) {
            this.floatNum('-' + ev.amount, c.x + (Math.random() - 0.5) * 30 * u, c.y - 10 * u, ev.kind === 'ivy' ? '#7be08f' : big ? '#ffd76a' : '#fff4e8', big ? 1.35 : 1);
            const col = ev.color && GLASS[ev.color] ? hexRgb(GLASS[ev.color].lit) : [1, 0.9, 0.7];
            const nshard = Math.min(18, 4 + ev.amount);
            this.burstShards(c, nshard, ev.idx);
            for (let k = 0; k < 8; k++) this.glows.spawn({ x: c.x, y: c.y, vx: (Math.random() - 0.5) * 500, vy: (Math.random() - 0.5) * 500, s: 8 * u, c: col, a: 1, life: 0.35, kind: 2, drag: 5 });
            this.glows.spawn({ x: c.x, y: c.y, s: 40 * u, gs: 300 * u, c: col, a: 0.9, life: 0.25, kind: 1 });
            if (big) { this.shake = Math.min(1, this.shake + 0.35); this.pauseT = 0.07; }
            else this.shake = Math.min(1, this.shake + 0.12);
            A.play(ev.kind === 'ivy' ? 'ivyTick' : 'hit', { amount: ev.amount });
          }
          if (ev.blocked > 0) { this.floatNum('-' + ev.blocked, c.x + 30 * u, c.y - 40 * u, '#9ac8ff', 0.8); A.play('block'); }
        } else {
          this.disp.php = ev.hp; this.disp.pward = ev.ward;
          const p = this.playerPoint();
          if (ev.amount > 0) {
            this.floatNum('-' + ev.amount, p.x, p.y - 30 * u, '#ff6a5a', 1.25);
            this.shake = Math.min(1, this.shake + 0.3 + Math.min(0.4, ev.amount / 30));
            this.redFlash = 1;
            this.pauseT = 0.06;
            A.play('hurt', { amount: ev.amount });
            for (let k = 0; k < 10; k++) this.topGlows.spawn({ x: p.x + (Math.random() - 0.5) * L.plate.w, y: p.y, vx: (Math.random() - 0.5) * 200, vy: -100 - Math.random() * 200, s: 10 * u, c: [1, 0.3, 0.25], a: 1, life: 0.5, kind: 2, grav: 600 });
          }
          if (ev.blocked > 0) {
            this.floatNum('-' + ev.blocked, p.x + 50 * u, p.y - 50 * u, '#9ac8ff', 0.9);
            A.play('block');
            for (let k = 0; k < 8; k++) this.topGlows.spawn({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 300, vy: (Math.random() - 0.5) * 200, s: 12 * u, c: [0.5, 0.7, 1], a: 1, life: 0.4, kind: 2, drag: 4 });
          }
        }
        break;
      }
      case 'ward': {
        if (ev.who === 'p') {
          this.disp.pward = ev.ward;
          const p = this.playerPoint();
          this.floatNum('+' + ev.amount, p.x - L.plate.w * 0.35, p.y - 28 * u, '#8ec0ff', 0.95);
          this.topGlows.spawn({ x: p.x - L.plate.w * 0.4, y: p.y, s: 30 * u, gs: 120 * u, c: [0.4, 0.6, 1], a: 1, life: 0.4, kind: 1 });
          A.play('ward');
        } else {
          const c = this.enemyCenter(ev.idx, 0.6);
          if (c.view) c.view.disp.ward = ev.ward;
          this.glows.spawn({ x: c.x, y: c.y, s: 50 * u, gs: 120 * u, c: [0.4, 0.6, 1], a: 1, life: 0.45, kind: 1 });
          A.play('ward');
        }
        break;
      }
      case 'heal': {
        if (ev.who === 'p') {
          this.disp.php = ev.hp;
          const p = this.playerPoint();
          this.floatNum('+' + ev.amount, p.x, p.y - 30 * u, '#7be08f', 1);
          for (let k = 0; k < 10; k++) this.topGlows.spawn({ x: p.x + (Math.random() - 0.5) * L.plate.w, y: p.y, vy: -60 - Math.random() * 80, s: 9 * u, c: [0.5, 1, 0.6], a: 1, life: 0.8, kind: 2 });
          A.play('heal');
        } else {
          const c = this.enemyCenter(ev.idx, 0.5);
          if (c.view) c.view.disp.hp = ev.hp;
          this.floatNum('+' + ev.amount, c.x, c.y - 20 * u, '#7be08f', 0.9);
          A.play('heal');
        }
        break;
      }
      case 'status': {
        const names = { ivy: 'Ivy', crack: 'Crack', dim: 'Dim', temper: 'Temper', thorns: 'Thorns', soot: 'Soot', shade: 'Eclipse' };
        const cols = { ivy: '#7be08f', crack: '#c08aff', dim: '#9aa0e8', temper: '#ff8a6a', thorns: '#b8d070', soot: '#a09898', shade: '#8a7ab8' };
        const pt = ev.who === 'p' ? this.playerPoint() : this.enemyCenter(ev.idx, 0.3);
        this.floatText(`${names[ev.key] || ev.key} ${ev.key === 'shade' ? '' : ev.amount}`, pt.x, pt.y - (ev.who === 'p' ? 56 : 10) * u, cols[ev.key] || '#fff', 0.85, 19);
        if (ev.key === 'ivy' && ev.who === 'e') { for (let k = 0; k < 8; k++) this.glows.spawn({ x: pt.x + (Math.random() - 0.5) * 60 * u, y: pt.y + 40 * u, vy: -80 - Math.random() * 60, vx: (Math.random() - 0.5) * 40, s: 12 * u, c: [0.4, 0.9, 0.5], a: 1, life: 0.7, kind: 0 }); A.play('ivy'); }
        else if (ev.key === 'crack' && ev.who === 'e') { if (pt.view) { pt.view.flashT = this.anim; } A.play('crack'); }
        else if (ev.key === 'temper') A.play('buff');
        else if (ev.who === 'p') A.play('debuff');
        else A.play('debuff');
        break;
      }
      case 'die': {
        const c = this.enemyCenter(ev.idx, 0.5);
        if (c.view) { c.view.deathT = this.anim; c.view.dead = true; this.shatterEnemy(c.view); }
        this.shake = Math.min(1, this.shake + 0.5);
        this.pauseT = 0.1;
        A.play('shatter');
        break;
      }
      case 'radiance': {
        this.flare = 1;
        this.radiantT = this.anim;
        this.shake = Math.min(1, this.shake + 0.55);
        this.pauseT = 0.09;
        this.floatText(`Radiance ${ev.dmg}`, L.W / 2, L.mode === 'wide' ? L.lancet.y + L.lancet.h + 30 * u : L.lancet.y + L.lancet.h + 64 * u, '#fff0b0', 1.4, 30);
        for (let i = 0; i < 5; i++) {
          const s = this.slotCenter(i);
          this.glows.spawn({ x: s.x, y: s.y, s: s.s.h * 1.5, w: 0.75, c: [1, 0.95, 0.75], a: 0.8, life: 0.7, kind: 0 });
          for (let k = 0; k < 10; k++) this.glows.spawn({ x: s.x, y: s.y, vx: (Math.random() - 0.5) * 300, vy: 200 + Math.random() * 500, s: 10 * u, c: [1, 0.9, 0.6], a: 1, life: 0.9, kind: 2, drag: 1.5 });
        }
        // every pane throws its own color at every enemy
        if (G.combat) {
          for (let i = 0; i < 5; i++) {
            const pw = this.dispWin[i];
            if (!pw) continue;
            const col = hexRgb(GLASS[pw.color] ? GLASS[pw.color].lit : '#ffffff');
            const sc = this.slotCenter(i);
            for (const e of G.combat.enemies) {
              const v = this.enemyViews.get(e.uid);
              if (!v || v.x === null) continue;
              const tx = v.x + v.w / 2 + (Math.random() - 0.5) * v.w * 0.3, ty = v.y + v.h * 0.5;
              const dx = tx - sc.x, dy = ty - sc.y, dist = Math.hypot(dx, dy) || 1;
              const sp = dist / 0.22;
              for (let k = 0; k < 3; k++) {
                this.glows.spawn({ x: sc.x, y: sc.y + sc.s.h * 0.2, vx: (dx / dist) * sp, vy: (dy / dist) * sp, s: 90 * u, w: 0.26, rot: Math.atan2(-dy, dx) - Math.PI / 2, c: col, a: 1.4, life: 0.26, kind: 3, delay: i * 0.03 + k * 0.035 });
              }
            }
          }
        }
        A.play('radiance', { colors: ev.colors });
        break;
      }
      case 'eclipsed':
        this.floatText('Eclipsed', L.W / 2, L.lancet.y + L.lancet.h + 30 * u, '#9a8ac8', 1.2, 26);
        A.play('soot');
        break;
      case 'clearWindow': {
        for (const p of this.dispWin) if (p) this.fading.push({ id: p.id, slot: this.dispWin.indexOf(p), t0: this.anim, radiant: ev.radiant });
        this.dispWin = [];
        if (ev.radiant) A.play('chime');
        break;
      }
      case 'enemyAct': {
        const c = this.enemyCenter(ev.idx, 0.5);
        if (c.view) {
          c.view.intentShown = false;
          if (ev.attack) c.view.lungeT = this.anim; else c.view.buffT = this.anim;
        }
        A.play(ev.attack ? 'enemyAttack' : 'enemyBuff', { id: G.combat && G.combat.enemies[ev.idx] ? G.combat.enemies[ev.idx].id : '' });
        break;
      }
      case 'summon': A.play('summon'); break;
      case 'iris': {
        const c = this.enemyCenter(ev.idx, 0.5);
        if (c.view) { c.view.irisTarget.set(GLASS[ev.color].lit); this.glows.spawn({ x: c.x, y: c.y, s: 60 * u, gs: 300 * u, c: hexRgb(GLASS[ev.color].lit), a: 1, life: 0.6, kind: 1 }); }
        A.play('iris');
        break;
      }
      case 'light': { const o = L.orb; this.topGlows.spawn({ x: o.x, y: o.y, s: o.r * 2, gs: 200 * u, c: [1, 0.8, 0.3], a: 1, life: 0.5, kind: 1 }); A.play('light'); break; }
      case 'cantAfford': {
        this.orbShake = this.anim;
        if (G.screen === 'combat') this.floatText('Not enough Light', L.orb.x + 70 * u, L.orb.y - 40 * u, '#ffb070', 1, 18);
        A.play('deny');
        break;
      }
      case 'draw': A.play('draw'); break;
      case 'reshuffle': A.play('shuffle'); break;
      case 'win': this.hud.showBanner('Mended', 1.4); A.play('win'); break;
      case 'lose': A.play('lose'); break;
      case 'pickCard': case 'scrub': A.play('pick'); break;
      case 'dragStart': A.play('lift'); break;
      case 'dragCancel': A.play('drop'); break;
      case 'select': A.play('pick'); break;
      case 'mark': { const c = this.enemyCenter(ev.idx, 0.5); this.enemyTip = { idx: ev.idx, t: G.time, x: c.x, y: c.y + (c.h || 100) * 0.55 }; A.play('click'); break; }
      case 'click': case 'press': A.play('click'); break;
      case 'nodeChosen': A.play('node'); break;
      case 'rewardPick': A.play(ev.i >= 0 ? 'take' : 'click'); break;
      case 'buy': A.play('buy'); break;
      case 'eventChoice': A.play('chime'); break;
      case 'restHeal': A.play('heal'); break;
      case 'anneal': A.play('anneal'); break;
      case 'treasureOpen': A.play('treasure'); break;
      case 'leaf': A.play('buff'); break;
      case 'power': A.play('power'); break;
      case 'sootCard': A.play('soot'); break;
      case 'clapper': A.play('bell'); break;
      case 'mute': A.setMuted(G.muted); break;
      case 'relic': A.play('treasure'); break;
      case 'card': A.play('take'); break;
      case 'remove': A.play('shatter'); break;
      case 'shatter': A.play('chime'); break;
      case 'deselect': A.play('drop'); break;
    }
  }

  blendFx(ev) {
    const G = this.G, L = G.layout, u = L.u;
    const rgb = hexRgb(ev.color);
    const s = this.slotCenter(ev.slot);
    if (ev.id === 'ember') {
      for (const e of G.combat ? G.combat.enemies : []) {
        if (!e.alive && !this.enemyViews.get(e.uid)) continue;
        const c = this.enemyCenter(e.slot, 0.2);
        for (let k = 0; k < 10; k++) this.glows.spawn({ x: c.x + (Math.random() - 0.5) * (c.w || 80) * 0.8, y: c.y - 80 * u - Math.random() * 80 * u, vy: 500 + Math.random() * 200, s: 14 * u, w: 0.5, c: [1, 0.5 + Math.random() * 0.3, 0.1], a: 1, life: 0.35, kind: 3, delay: k * 0.015 });
      }
    } else if (ev.id === 'violet' || ev.id === 'briar') {
      const c = this.enemyCenter(ev.target, 0.4);
      for (let k = 0; k < 14; k++) {
        const t = k / 14;
        this.glows.spawn({ x: lerp(s.x, c.x, t), y: lerp(s.y, c.y, t), s: 12 * u, c: rgb, a: 1, life: 0.35, kind: 0, delay: t * 0.12 });
      }
    } else if (ev.id === 'halo' || ev.id === 'tide' || ev.id === 'bloom') {
      const p = this.playerPoint();
      for (let k = 0; k < 14; k++) {
        const t = k / 14;
        this.topGlows.spawn({ x: lerp(s.x, p.x, t), y: lerp(s.y, p.y, t), s: 12 * u, c: rgb, a: 1, life: 0.35, kind: 0, delay: t * 0.12 });
      }
      this.topGlows.spawn({ x: p.x, y: p.y, s: 40 * u, gs: 220 * u, c: rgb, a: 1, life: 0.5, kind: 1, delay: 0.12 });
    }
  }

  burstShards(c, n, idx) {
    const v = c.view;
    const cols = v ? this.enemyColors(v) : [[1, 1, 1]];
    const floorY = v ? v.y + v.h : c.y + 60;
    const u = this.G.layout.u;
    for (let k = 0; k < n; k++) {
      const col = cols[(Math.random() * cols.length) | 0];
      this.shards.spawn(c.x + (Math.random() - 0.5) * 30 * u, c.y + (Math.random() - 0.5) * 30 * u, (Math.random() - 0.5) * 520 * u, -200 * u - Math.random() * 380 * u, (5 + Math.random() * 7) * u, col, floorY + Math.random() * 26 * u, 1.6);
    }
  }

  enemyColors(v) {
    if (v.colors) return v.colors;
    const out = [];
    for (const p of v.parts) {
      const g = p.glass.glass || p.glass;
      const data = g.data;
      for (let k = 0; k < 40 && out.length < 24; k++) {
        const x = (Math.random() * g.w) | 0, y = (Math.random() * g.h) | 0;
        const i = (y * g.w + x) * 4;
        if (data[i + 3] > 70) out.push([data[i] / 255 * 1.3, data[i + 1] / 255 * 1.3, data[i + 2] / 255 * 1.3]);
      }
    }
    if (!out.length) out.push([1, 1, 1]);
    v.colors = out;
    return out;
  }

  shatterEnemy(v) {
    const u = this.G.layout.u;
    const cols = this.enemyColors(v);
    const n = Math.min(70, 24 + Math.round((v.w * v.h) / (900 * u * u)));
    for (let k = 0; k < n; k++) {
      const x = v.x + Math.random() * v.w, y = v.y + Math.random() * v.h;
      const dx = x - (v.x + v.w / 2), dy = y - (v.y + v.h / 2);
      this.shards.spawn(x, y, dx * 4 + (Math.random() - 0.5) * 300 * u, dy * 3 - 300 * u - Math.random() * 300 * u, (6 + Math.random() * 12) * u, cols[k % cols.length], v.y + v.h + Math.random() * 30 * u, 2.2);
    }
    for (let k = 0; k < 20; k++) this.glows.spawn({ x: v.x + v.w / 2, y: v.y + v.h / 2, vx: (Math.random() - 0.5) * 700, vy: (Math.random() - 0.5) * 700, s: 12 * u, c: [1, 0.95, 0.8], a: 1, life: 0.5, kind: 2, drag: 3 });
    this.glows.spawn({ x: v.x + v.w / 2, y: v.y + v.h / 2, s: v.h * 0.6, gs: v.h * 4, c: [1, 0.95, 0.85], a: 1, life: 0.35, kind: 1 });
    this.glows.spawn({ x: v.x + v.w / 2, y: v.y + v.h / 2, s: v.h * 1.4, c: [1, 0.9, 0.75], a: 1, life: 0.3, kind: 0 });
  }

  floatNum(text, x, y, color, scale) { this.floatText(text, x, y, color, scale, 30, true); }
  floatText(text, x, y, color, scale, size = 22, num = false) {
    let f = this.floaters.find((q) => !q.on);
    if (!f) f = this.floaters[0];
    const L = this.G.layout;
    const px = Math.max(14, size * Math.min(1.25, L.u));
    const key = text + '|' + color + '|' + px;
    const g0 = f.l.ctx;
    g0.font = `bold ${px}px ${FONT}`;
    const w = g0.measureText(text).width + px * 0.8;
    f.l.set(key, w, px * 1.5, this.dpr || 1, (g, W, H) => {
      g.font = `bold ${px}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = Math.max(3, px * 0.2);
      g.strokeStyle = 'rgba(10,6,12,0.95)';
      g.strokeText(text, W / 2, H / 2);
      g.fillStyle = color;
      g.fillText(text, W / 2, H / 2);
    });
    f.on = true; f.t = 0; f.x = clamp(x, w / 2 + 4, L.W - w / 2 - 4); f.y = y;
    f.w = w * scale; f.h = px * 1.3 * scale;
    // big announcements hold their place; small numbers step around them
    for (let k = 0; k < 6 && scale < 1.3; k++) {
      let hit = false;
      for (const o of this.floaters) {
        if (o === f || !o.on) continue;
        if (Math.abs(o.x - f.x) < (o.w + f.w) / 2 && Math.abs(o.y - f.y) < (o.h + f.h) / 2) { f.y = o.y + (o.h + f.h) / 2 + 2; hit = true; }
      }
      if (!hit) break;
    } f.vy = num ? -70 : -40; f.life = num ? 0.9 : 1.1; f.s = scale; f.num = num;
  }
  drawFloaters(dt) {
    for (const f of this.floaters) {
      if (!f.on) { f.l.mesh.visible = false; continue; }
      f.t += dt;
      if (f.t > f.life) { f.on = false; f.l.mesh.visible = false; continue; }
      f.y += f.vy * dt;
      f.vy *= Math.exp(-2.5 * dt);
      const pop = f.t < 0.12 ? easeBack(f.t / 0.12) : 1;
      const op = f.t > f.life - 0.3 ? (f.life - f.t) / 0.3 : 1;
      this.placeLabel(f.l, f.x, f.y, op, f.s * (0.6 + 0.4 * pop));
    }
  }

  // ================================================================ combat
  drawCombat() {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const now = this.clock;
    // ----- the window
    const shown = [];
    for (let i = 0; i < 5; i++) {
      const p = this.dispWin[i];
      if (!p) { shown.push(null); continue; }
      const a = clamp((now - p.appear) / 0.12, 0, 1);
      shown.push(a > 0 ? { id: p.id, a } : null);
    }
    let paneIdx = 0;
    const radiantGlow = this.radiantT !== undefined ? Math.max(0, 1 - (this.anim - this.radiantT) / 0.6) : 0;
    for (let i = 0; i < 5; i++) {
      const p = this.dispWin[i];
      if (!p) continue;
      const a = clamp((now - p.appear) / 0.1, 0, 1);
      if (a <= 0) continue;
      const pm = this.panes[paneIdx++];
      this.placePane(pm, p.id, L.lancet.slots[i], a, 1.25 + radiantGlow * 0.6 + (1 - a) * 1.2, 0);
      if (a < 1 && !p.landed) { p.landed = true; this.landFx(i, p); }
    }
    // fading panes (after Radiance or end of turn)
    for (let k = this.fading.length - 1; k >= 0; k--) {
      const f = this.fading[k];
      const t = (this.anim - f.t0) / (f.radiant ? 0.7 : 0.35);
      if (t >= 1 || paneIdx >= this.panes.length) { this.fading.splice(k, 1); continue; }
      const pm = this.panes[paneIdx++];
      const slot = L.lancet.slots[Math.max(0, f.slot)];
      this.placePane(pm, f.id, slot, 1 - t, f.radiant ? 1.3 + (1 - t) * 0.8 : 1.0, f.radiant ? t * 0.9 : t * 0.6);
      shown[Math.max(0, f.slot)] = shown[Math.max(0, f.slot)] || { id: f.id, a: 1 - t };
    }
    this.lightFromWindow(shown, radiantGlow * 0.25);
    const shade = c.player.shade > 0 ? 1 : 0;
    this.bgMat.uniforms.shade.value = damp(this.bgMat.uniforms.shade.value, shade, 4, this.adt);
    this.beamMat.uniforms.shade.value = this.bgMat.uniforms.shade.value;
    this.beamMat.uniforms.amt.value = 1 + radiantGlow * 0.9;
    this.dustMat.uniforms.amt.value = 1 + radiantGlow;
    // ----- first fight: a trail of light shows the way from the hand to the window
    if (G.tutorial && !G.hint.dragShown && G.canAct() && !G.g.mode && c.hand.length) {
      const ph = (this.anim % 1.6) / 1.6;
      if (!this.tutT || this.anim - this.tutT > 0.05) {
        this.tutT = this.anim;
        const sl = L.lancet.slots[Math.min(4, c.window.length)];
        const x0 = L.W / 2, y0 = L.handTop + L.card.h * 0.3, x1 = sl.x + sl.w / 2, y1 = sl.y + sl.h * 0.6;
        const e = easeInOut(ph);
        this.topGlows.spawn({ x: lerp(x0, x1, e), y: lerp(y0, y1, e) - Math.sin(ph * Math.PI) * 30 * u, s: 22 * u, c: [1, 0.85, 0.5], a: 0.7 * Math.sin(ph * Math.PI), life: 0.45, kind: 0 });
      }
    }
    // ----- enemies
    this.drawEnemies();
    // ----- hand
    this.drawHand();
    // ----- player plate and Light orb
    this.drawPlate();
    this.drawOrb();
    // sync display numbers when nothing is pending
    let pending = false;
    for (const ev of G.fxq) if (!ev.done) { pending = true; break; }
    this.fxPending = pending;
    if (!pending) {
      this.disp.php = c.player.hp; this.disp.pward = c.player.ward;
      // keep the shown window true to the real one
      for (let i = 0; i < 5; i++) {
        const w = c.window[i], d = this.dispWin[i];
        if (w && (!d || d.id !== w.id)) this.dispWin[i] = { id: w.id, color: w.color, appear: -1, uid: w.uid, at: -1, landed: true };
        else if (!w && d) { this.fading.push({ id: d.id, slot: i, t0: this.anim, radiant: false }); this.dispWin[i] = null; }
      }
      for (const e of c.enemies) { const v = this.enemyViews.get(e.uid); if (v && e.alive) { v.disp.hp = e.hp; v.disp.ward = e.ward; } }
    }
    // can anything be played?
    let any = false;
    for (let i = 0; i < c.hand.length; i++) if (c.canPlay(i)) { any = true; break; }
    this.noPlays = !any && !pending;
    this.redFlash = Math.max(0, this.redFlash - this.adt * 3);
  }

  placePane(pm, id, slot, alpha, light, dissolve) {
    const m = pm.mesh;
    if (pm.id !== id) { pm.mat.uniforms.map.value = this.tex.pane(id); pm.id = id; }
    m.visible = true;
    m.position.set(slot.x + slot.w / 2, -(slot.y + slot.h / 2), 0);
    m.scale.set(slot.w, slot.h, 1);
    m.rotation.set(0, 0, 0);
    const u = pm.mat.uniforms;
    u.opacity.value = alpha;
    u.light.value = light * (0.92 + 0.08 * Math.sin(this.anim * 0.7 + slot.x * 0.01));
    u.archInfo.value.set(slot.w / 2, slot.h, slot.h - (slot.w / 2) * 1.732, 1);
    u.dissolve.value = dissolve;
    u.time.value = this.anim;
    u.sheen.value = 0.25;
    u.tilt.value.set(Math.sin(this.anim * 0.3) * 0.1, 0);
  }

  landFx(i, p) {
    const s = this.slotCenter(i);
    const u = this.G.layout.u;
    const col = hexRgb(GLASS[p.color].lit);
    this.glows.spawn({ x: s.x, y: s.y, s: s.s.h * 1.4, w: 0.7, c: col, a: 1.1, life: 0.4, kind: 0 });
    for (let k = 0; k < 8; k++) this.glows.spawn({ x: s.x + (Math.random() - 0.5) * s.s.w, y: s.s.y + s.s.h, vx: (Math.random() - 0.5) * 120, vy: 40 + Math.random() * 120, s: 7 * u, c: [1, 0.95, 0.8], a: 0.8, life: 0.6, kind: 2, drag: 2 });
    this.audio.play('set', { color: p.color, slot: i });
  }

  drawEnemies() {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const list = G.displayEnemies();
    const rects = enemyRects(L, list);
    this.slotW = L.enemyArea.w / Math.max(1, list.length);
    const seen = new Set();
    const dragging = G.g.mode === 'drag';
    let hoverIdx = -1;
    let targetIdx = -1;
    if (dragging) {
      const inst = c.hand.find((h) => h.uid === G.g.uid);
      const st = inst ? cardStats(inst) : null;
      if (st && st.target) { hoverIdx = G.enemyAt(G.g.x, G.g.y); targetIdx = hoverIdx >= 0 ? hoverIdx : (G.g.y < L.playLine ? c.marked : -1); }
    } else if (G.selected >= 0) {
      const inst = c.hand.find((h) => h.uid === G.selected);
      if (inst && cardStats(inst).target) targetIdx = c.marked;
    }
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      seen.add(e.uid);
      let v = this.enemyViews.get(e.uid);
      if (!v) { v = new EnemyView(this, e); this.enemyViews.set(e.uid, v); this.audio.play('assemble'); }
      const r = rects[i];
      if (v.x === null) { v.x = r.x; v.y = r.y; v.w = r.w; v.h = r.h; }
      const k = 1 - Math.exp(-8 * this.adt);
      v.x += (r.x - v.x) * k; v.y += (r.y - v.y) * k; v.w += (r.w - v.w) * k; v.h += (r.h - v.h) * k;
      this.drawEnemy(v, e, e.slot === targetIdx, e.slot === c.marked && c.alive().length > 1);
    }
    for (const [uid, v] of this.enemyViews) if (!seen.has(uid)) { v.dispose(); this.enemyViews.delete(uid); }
  }

  drawEnemy(v, e, targeted, marked) {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const t = this.anim + v.uid * 1.7;
    const age = this.anim - v.born;
    const appear = clamp(age / 0.5, 0, 1);
    // whole-body motion
    let bx = 0, by = 0, bs = 1;
    const lt = this.anim - v.lungeT;
    if (lt >= 0 && lt < 0.45) {
      const k = lt < 0.12 ? easeOut(lt / 0.12) : 1 - easeInOut((lt - 0.12) / 0.33);
      bs += 0.1 * k; by += 26 * u * k;
    }
    const ht = this.anim - v.hurtT;
    if (ht >= 0 && ht < 0.4) bx += Math.sin(ht * 70) * 9 * u * v.shakeAmp * (1 - ht / 0.4);
    const bt = this.anim - v.buffT;
    if (bt >= 0 && bt < 0.5) bs += 0.05 * Math.sin((bt / 0.5) * Math.PI);
    const deathK = v.dead ? clamp((this.anim - v.deathT) / 0.45, 0, 1) : 0;
    const box = { x: v.x + bx, y: v.y + by, w: v.w, h: v.h };
    // scale about the feet
    const fx = box.x + box.w / 2, fy = box.y + box.h;
    box.w *= bs * (0.6 + 0.4 * easeBack(appear)); box.h *= bs * (0.6 + 0.4 * easeBack(appear));
    box.x = fx - box.w / 2; box.y = fy - box.h;
    const flash = Math.max(0, 1 - (this.anim - v.flashT) / 0.14);
    const crack = e.alive ? clamp(1 - v.disp.hp / Math.max(1, v.disp.maxHp), 0, 1) * 0.9 : 1;
    const avg = this.bgMat.uniforms.avgLight.value;
    const targetPulse = targeted ? 0.18 + 0.1 * Math.sin(this.anim * 9) : 0;
    // iris color for the Rose Eye
    if (e.iris) v.irisTarget.set(GLASS[e.iris].lit);
    v.irisColor.lerp(v.irisTarget, 1 - Math.exp(-6 * this.adt));
    for (const p of v.parts) {
      const part = p.part;
      const pr = part.rect;
      const pw = (pr[2] - pr[0]) * box.w, ph = (pr[3] - pr[1]) * box.h;
      const px = box.x + pr[0] * box.w, py = box.y + pr[1] * box.h;
      const pvx = px + part.pivot[0] * pw, pvy = py + part.pivot[1] * ph;
      const A = this.partAnim(part.anim, t, v, e, pw, ph);
      let ox = px + pw / 2 - pvx, oy = py + ph / 2 - pvy;
      ox *= A.sx; oy *= A.sy;
      const cs = Math.cos(A.rot), sn = Math.sin(A.rot);
      const cx = pvx + ox * cs - oy * sn + A.dx;
      const cy = pvy + ox * sn + oy * cs + A.dy;
      const m = p.mesh;
      m.visible = true;
      m.position.set(cx, -cy, 0);
      m.scale.set(pw * A.sx, ph * A.sy, 1);
      m.rotation.set(0, 0, -A.rot);
      const U = p.mat.uniforms;
      U.time.value = this.anim;
      U.flash.value = flash * 0.55 + targetPulse;
      U.opacity.value = appear * (1 - deathK * 0.2);
      U.dissolve.value = deathK;
      U.crackAmt.value = crack;
      if (v.crackAt) U.crackAt.value.set(v.crackAt[0], v.crackAt[1]);
      U.archInfo.value.set(pw / 2, ph, ph, 0);
      U.lit.value.copy(avg);
      U.light.value = 1.1 + 0.06 * Math.sin(this.anim * 1.3 + v.uid);
      U.tilt.value.set(Math.sin(t * 0.5) * 0.15, 0);
      if (part.tintable) { U.mulTint.value.copy(v.irisColor); }
    }
    // shadow on the floor
    const sh = v.shadow;
    sh.visible = true;
    sh.position.set(v.x + v.w / 2, -(v.y + v.h - 4 * u), 0);
    sh.scale.set(v.w * 0.9, Math.max(16 * u, v.h * 0.12), 1);
    v.shadowMat.uniforms.opacity.value = 0.55 * appear * (1 - deathK);
    // labels
    if (!e.alive || v.dead) { v.hp.mesh.visible = false; v.intent.mesh.visible = false; return; }
    this.drawEnemyBar(v, e, marked);
    this.drawIntent(v, e, c);
    // marked ring under the feet
    if (marked && G.screen === 'combat') {
      if (!v.ringT || this.anim - v.ringT > 0.9) {
        v.ringT = this.anim;
        this.glows.spawn({ x: v.x + v.w / 2, y: v.y + v.h - 2 * u, s: v.w * 0.7, w: 1.0, gs: 20 * u, c: [1, 0.85, 0.5], a: 0.5, life: 0.9, kind: 1 });
      }
    }
    if (targeted && (!v.tgtT || this.anim - v.tgtT > 0.25)) {
      v.tgtT = this.anim;
      this.glows.spawn({ x: v.x + v.w / 2, y: v.y + v.h * 0.5, s: v.h * 0.9, gs: v.h * 0.4, c: [1, 0.85, 0.5], a: 0.6, life: 0.4, kind: 1 });
    }
  }

  partAnim(kind, t, v, e, pw, ph) {
    const A = this._A || (this._A = { rot: 0, sx: 1, sy: 1, dx: 0, dy: 0 });
    A.rot = 0; A.sx = 1; A.sy = 1; A.dx = 0; A.dy = 0;
    const u = this.G.layout.u;
    const lt = this.anim - v.lungeT;
    const atk = lt >= 0 && lt < 0.45 ? Math.sin(Math.min(1, lt / 0.45) * Math.PI) : 0;
    switch (kind) {
      case 'hop': { const h = Math.abs(Math.sin(t * 3.2)); A.dy = -h * 7 * u; A.sy = 1 - (1 - h) * 0.06; A.sx = 1 + (1 - h) * 0.05; break; }
      case 'breathe': A.sy = 1 + Math.sin(t * 1.7) * 0.022; A.sx = 1 - Math.sin(t * 1.7) * 0.01; break;
      case 'sac': { const s = Math.max(0, Math.sin(t * 2.2)); A.sx = A.sy = 0.85 + s * 0.3; break; }
      case 'flapL': A.sx = 0.7 + 0.3 * Math.cos(t * 8) - atk * 0.2; A.rot = Math.sin(t * 8) * 0.05; break;
      case 'flapR': A.sx = 0.7 + 0.3 * Math.cos(t * 8) - atk * 0.2; A.rot = -Math.sin(t * 8) * 0.05; break;
      case 'hover': A.dy = Math.sin(t * 2.2) * 5 * u; break;
      case 'sway': A.rot = Math.sin(t * 1.3) * 0.07 - atk * 0.25; break;
      case 'wisp': A.rot = Math.sin(t * 2.6) * 0.12; A.sx = 1 + Math.sin(t * 3.1) * 0.08; break;
      case 'swing': A.rot = Math.sin(t * 1.6) * 0.1 + atk * 0.4; break;
      case 'snap': A.rot = Math.sin(t * 1.2) * 0.05 - atk * 0.35; break;
      case 'flicker': A.sy = 1 + Math.sin(t * 13) * 0.06 + Math.sin(t * 7.3) * 0.05; A.sx = 1 - Math.sin(t * 11) * 0.05; A.rot = Math.sin(t * 5) * 0.06; break;
      case 'float': A.dy = Math.sin(t * 2.4) * 6 * u; A.rot = Math.sin(t * 1.4) * 0.18; break;
      case 'shield': A.rot = Math.sin(t * 0.9) * 0.04; A.dx = atk * 6 * u; break;
      case 'sword': A.rot = Math.sin(t * 0.8) * 0.05 + (lt >= 0 && lt < 0.45 ? (lt < 0.12 ? -0.9 * (lt / 0.12) : -0.9 + 1.5 * easeOut((lt - 0.12) / 0.33)) : 0); break;
      case 'armL': A.rot = Math.sin(t * 1.1) * 0.05 + atk * 0.6; break;
      case 'armR': A.rot = -Math.sin(t * 1.1) * 0.05 - atk * 0.6; break;
      case 'spin': A.rot = t * 0.5; break;
      case 'sing': A.sx = A.sy = 1 + Math.max(0, Math.sin(t * 3)) * 0.04 + atk * 0.1; break;
      case 'spinSlow': A.rot = t * 0.07; break;
      case 'blink': { const b = (t % 5.3) < 0.15 ? 0.15 : 1; A.sy = b; break; }
      case 'look': {
        const G = this.G;
        const tx = G.g.mode === 'drag' ? G.g.x : G.pointer.x >= 0 ? G.pointer.x : G.layout.W / 2;
        const ty = G.g.mode === 'drag' ? G.g.y : G.pointer.y >= 0 ? G.pointer.y : G.layout.H;
        const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
        const dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy) || 1;
        v.lookX = damp(v.lookX, (dx / d) * pw * 0.55, 6, this.adt);
        v.lookY = damp(v.lookY, (dy / d) * ph * 0.55, 6, this.adt);
        A.dx = v.lookX; A.dy = v.lookY;
        break;
      }
    }
    return A;
  }

  drawEnemyBar(v, e, marked) {
    const L = this.G.layout, u = L.u;
    const w = Math.min(clamp(v.w * 0.85, 100 * u, 170 * u), this.slotW * 0.96), h = 44 * u;
    const st = [];
    if (e.iris) st.push(['iris_' + e.iris, '\u00bd']);
    for (const k of ['ivy', 'crack', 'dim', 'temper', 'thorns']) if (e[k] > 0) st.push([k, e[k]]);
    const hp = Math.max(0, Math.round(v.disp.hp)), max = e.maxHp, ward = v.disp.ward;
    const key = `${hp}|${max}|${ward}|${st.map((s) => s.join(':')).join(',')}|${marked ? 1 : 0}|${w | 0}`;
    v.hp.set(key, w, h, this.dpr, (g, W, H) => drawBar(g, W, H, hp, max, ward, st, u, marked));
    this.placeLabel(v.hp, v.x + v.w / 2, v.y + v.h + h / 2 + 4 * u, 1);
  }

  drawIntent(v, e, c) {
    const L = this.G.layout, u = L.u;
    const info = c.intentInfo(e);
    if (!info || !v.intentShown || this.G.enemyPhase) { v.intent.mesh.visible = false; return; }
    const w = 124 * u, h = 52 * u;
    const key = `${info.name}|${info.dmg}|${info.hits}|${info.kinds.join(',')}`;
    v.intent.set(key, w, h, this.dpr, (g, W, H) => drawIntentIcon(g, W, H, info, u));
    const bob = Math.sin(this.anim * 2.5 + v.uid) * 3 * u;
    this.placeLabel(v.intent, v.x + v.w / 2, v.y - h / 2 + 2 * u + bob, 1);
  }

  drawPlate() {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const p = c.player;
    const r = L.plate;
    const st = [];
    for (const k of ['temper', 'thorns', 'dim', 'crack', 'ivy', 'soot', 'shade']) if (p[k] > 0) st.push([k, p[k]]);
    for (const k of Object.keys(p.powers)) st.push(['pw_' + k, p.powers[k]]);
    const hp = Math.max(0, Math.round(this.disp.php)), ward = this.disp.pward;
    const h = r.h + 26 * u;
    const key = `${hp}|${p.maxHp}|${ward}|${st.map((s) => s.join(':')).join(',')}|${r.w | 0}|${this.redFlash > 0.5 ? 1 : 0}`;
    this.plate.set(key, r.w, h, this.dpr, (g, W, H) => drawPlayerPlate(g, W, H, hp, p.maxHp, ward, st, u, this.redFlash > 0.5));
    this.placeLabel(this.plate, r.x + r.w / 2, r.y + r.h / 2 + 13 * u - (L.mode === 'portrait' ? 0 : 0), 1);
  }

  drawOrb() {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const o = L.orb;
    const light = c.player.light, max = c.player.maxLight;
    const s = o.r * 2.3;
    const key = `${light}|${max}|${s | 0}`;
    this.orb.set(key, s, s, this.dpr, (g, W, H) => drawLightOrb(g, W, H, light, max));
    const sh = this.orbShake && this.anim - this.orbShake < 0.35 ? Math.sin((this.anim - this.orbShake) * 60) * 6 * u : 0;
    this.placeLabel(this.orb, o.x + sh, o.y, 1, 1 + 0.03 * Math.sin(this.anim * 2.2));
    if (light > 0 && Math.random() < this.adt * 3) this.topGlows.spawn({ x: o.x + (Math.random() - 0.5) * o.r, y: o.y + (Math.random() - 0.5) * o.r, vy: -30, s: 6 * u, c: [1, 0.85, 0.4], a: 0.8, life: 0.8, kind: 2 });
  }

  // ---------------------------------------------------------------- the hand
  cardFor(uid) {
    for (const cv of this.cards) if (cv.used && cv.uid === uid) return cv;
    return null;
  }
  newCard(uid, inst, x, y, s) {
    let cv = this.cards.find((q) => !q.used);
    if (!cv) return null;
    cv.reset();
    cv.used = true; cv.uid = uid; cv.inst = inst;
    cv.x = x; cv.y = y; cv.s = s; cv.a = 0;
    return cv;
  }

  drawHand() {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    const hand = c.hand;
    const n = hand.length;
    const slots = handSlots(L, n);
    const g = G.g;
    const dt = this.adt;
    const touchLift = g.mode === 'hand' && g.type === 'touch';
    const liftUid = g.mode === 'drag' ? -1 : g.mode === 'hand' ? g.uid : G.selected >= 0 ? G.selected : g.hover;
    const dragUid = g.mode === 'drag' ? g.uid : -1;
    const liftIdx = hand.findIndex((h) => h.uid === liftUid);
    const live = new Set();
    // cards drawn this turn appear when their draw event has played
    if (!this.drawSeen) this.drawSeen = new Map();
    for (let i = 0; i < n; i++) {
      const inst = hand[i];
      live.add(inst.uid);
      let cv = this.cardFor(inst.uid);
      if (!cv) {
        const pendingDraw = G.fxq.find((ev) => ev.t === 'draw' && ev.uid === inst.uid && !ev.done);
        if (pendingDraw) continue;
        const dp = L.drawPile;
        cv = this.newCard(inst.uid, inst, dp.x + dp.w / 2, dp.y + dp.h / 2, 0.25);
        if (!cv) continue;
      }
      cv.mode = 'hand';
      const sl = slots[i];
      let tx = sl.x, ty = sl.y, ts = 1, trot = sl.rot, lift = 0, order = 11 + i * 0.02;
      if (liftIdx >= 0 && i !== liftIdx && inst.uid !== dragUid) {
        const d = i - liftIdx;
        tx += Math.sign(d) * Math.max(0, 22 * u - Math.abs(d) * 4 * u);
      }
      const st = cardStats(inst);
      const canPay = st.cost <= c.player.light;
      if (inst.uid === dragUid) {
        const pos = G.dragCardPos();
        const inZone = g.y < L.playLine;
        tx = pos.x; ty = pos.y; ts = inZone ? 0.9 : 1.08; trot = 0; lift = 1; order = 13;
      } else if (inst.uid === liftUid) {
        if (touchLift || (G.selected === inst.uid && L.mode === 'portrait')) {
          ts = L.liftScale;
          tx = clamp(sl.x, (L.card.w * ts) / 2 + 4, L.W - (L.card.w * ts) / 2 - 4);
          ty = L.handTop - (L.card.h * ts) / 2 + (L.mode === 'portrait' ? 6 : 14) * u;
        } else {
          ts = L.mode === 'desktop' ? 1.22 : 1.3;
          ty = L.H - L.safe.b - (L.card.h * ts) / 2 - 4 * u;
          tx = clamp(sl.x, (L.card.w * ts) / 2 + 4, L.W - (L.card.w * ts) / 2 - 4);
        }
        trot = 0; lift = 0.6; order = 12.5;
      }
      // follow: dragged cards with a little weight, others springier
      const rate = inst.uid === dragUid ? 26 : 13;
      const k = 1 - Math.exp(-rate * dt);
      const ox = cv.x, oy = cv.y;
      cv.x += (tx - cv.x) * k; cv.y += (ty - cv.y) * k;
      cv.vx = dt > 0 ? (cv.x - ox) / dt : 0; cv.vy = dt > 0 ? (cv.y - oy) / dt : 0;
      // springy scale with overshoot
      const sk = 300, sd = 22;
      cv.vs += ((ts - cv.s) * sk - cv.vs * sd) * dt;
      cv.s += cv.vs * dt;
      cv.rot += (trot - cv.rot) * k;
      cv.a = Math.min(1, cv.a + dt * 6);
      cv.lift += (lift - cv.lift) * (1 - Math.exp(-12 * dt));
      // handling glass: it swings against the motion and wobbles back
      const tTy = clamp(cv.vx * 0.0011, -0.55, 0.55), tTx = clamp(-cv.vy * 0.0009, -0.45, 0.45);
      cv.tiltY.v += ((tTy - cv.tiltY.x) * 170 - cv.tiltY.v * 11) * dt; cv.tiltY.x += cv.tiltY.v * dt;
      cv.tiltX.v += ((tTx - cv.tiltX.x) * 170 - cv.tiltX.v * 11) * dt; cv.tiltX.x += cv.tiltX.v * dt;
      // face with live numbers (and the seam it would make while dragged over the window)
      const preview = inst.uid === dragUid && g.y < L.playLine;
      const nums = c.displayNumbers(inst, preview);
      cv.setFace(this.tex.face(inst, nums, canPay ? null : { costColor: '#ff9a8a' }));
      cv.draw(L.card.w, L.card.h, order, canPay ? (inst.uid === liftUid ? 1.15 : 1.05) : 0.72, canPay ? 0 : 0.55, inst.uid === dragUid ? 30 : inst.uid === liftUid ? 10 : 0);
      if (inst.uid === dragUid) {
        this.dragPreview(inst, st, preview);
        // the pane casts its colored light on the stone below it
        if (Math.random() < dt * 30) {
          const col = hexRgb(GLASS[st.color].lit);
          this.glows.spawn({ x: cv.x + 16 * u, y: cv.y + L.card.h * 0.7, s: L.card.w * 1.4, w: 1.2, c: col, a: 0.18, life: 0.25, kind: 0 });
        }
      }
    }
    // cards that left the hand: flying to the window, or swept to the used pile
    for (const cv of this.cards) {
      if (!cv.used || live.has(cv.uid)) continue;
      const fl = G.flying.find((f) => f.uid === cv.uid);
      if (fl) {
        const t = clamp((this.clock - fl.t0) / FLIGHT, 0, 1);
        if (cv.mode !== 'fly') { cv.mode = 'fly'; cv.fx0 = cv.x; cv.fy0 = cv.y; cv.fs0 = cv.s; }
        const s = this.slotCenter(fl.slot);
        const e = easeInOut(t);
        cv.x = lerp(cv.fx0, s.x, e); cv.y = lerp(cv.fy0, s.y, e) - Math.sin(t * Math.PI) * 30 * u;
        cv.s = lerp(cv.fs0, (s.s.w / L.card.w) * 1.05, e);
        cv.rot = lerp(cv.rot, 0, 0.3);
        cv.tiltX.x = Math.sin(t * Math.PI) * 0.5; cv.tiltY.x = 0;
        cv.a = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
        cv.lift = 1 - t;
        cv.draw(L.card.w, L.card.h, 14, 1.2, 0, 40);
        if (t >= 1) { cv.used = false; cv.mesh.visible = false; cv.shadow.visible = false; }
        continue;
      }
      if (cv.mode === 'fly') { cv.used = false; cv.mesh.visible = false; cv.shadow.visible = false; continue; }
      // swept away at the end of the turn
      if (cv.mode !== 'leave') { cv.mode = 'leave'; cv.leaveT = this.anim; cv.lx0 = cv.x; cv.ly0 = cv.y; }
      const t = clamp((this.anim - cv.leaveT) / 0.38, 0, 1);
      const dp = L.discardPile;
      const e = easeInOut(t);
      cv.x = lerp(cv.lx0, dp.x + dp.w / 2, e); cv.y = lerp(cv.ly0, dp.y + dp.h / 2, e);
      cv.s = lerp(1, 0.2, e); cv.rot += dt * 4; cv.a = 1 - t * 0.6;
      cv.draw(L.card.w, L.card.h, 11, 0.9, 0.3, 0);
      if (t >= 1) { cv.used = false; cv.mesh.visible = false; cv.shadow.visible = false; }
    }
  }

  dragPreview(inst, st, inZone) {
    const G = this.G, L = G.layout, c = G.combat, u = L.u;
    if (!inZone) return;
    const slotI = Math.min(4, c.window.length);
    const slot = L.lancet.slots[slotI];
    // ghost pane in the next slot
    const gm = this.ghost;
    gm.mat.uniforms.map.value = this.tex.pane(inst.id);
    gm.mesh.visible = true;
    gm.mesh.position.set(slot.x + slot.w / 2, -(slot.y + slot.h / 2), 0);
    gm.mesh.scale.set(slot.w, slot.h, 1);
    const U = gm.mat.uniforms;
    U.opacity.value = 0.55 + 0.2 * Math.sin(this.anim * 8);
    U.ghost.value = 0.6;
    U.archInfo.value.set(slot.w / 2, slot.h, slot.h - (slot.w / 2) * 1.732, 1);
    U.light.value = 1.2;
    // what the seam will do
    const seam = c.seamFor(inst);
    let html = '', color = GLASS[st.color].lit;
    if (seam.kind === 'blend') {
      color = seam.blend.color;
      html = `<span style="color:${color}">${seam.blend.name}</span>: ${blendText(seam.blend.id, c)}`;
    } else if (seam.kind === 'deepen') html = `<span style="color:${color}">Deepen</span>: numbers x${c.deepenMult()}`;
    else if (seam.kind === 'soot') { html = 'Soot: this seam is smothered'; color = '#8a8080'; }
    else if (seam.kind === 'dark') { html = 'Dark pane: no seam'; color = '#8a8080'; }
    else if (seam.kind === 'clear') html = 'Clear: the next pane Deepens';
    else html = c.window.length === 0 ? 'First pane of the window' : '';
    if (seam.mult >= 2 && c.leaf) html += ' (Gold Leaf x2)';
    const need = c.slotsNeeded();
    if (c.window.length + 1 >= need) {
      const colors = new Set(c.window.map((w) => w.color).concat([st.color]).filter((k) => 'RCAV'.includes(k))).size;
      html += (html ? '<br>' : '') + (c.player.shade > 0 ? '<span style="color:#9a8ac8">Eclipsed: no Radiance</span>' : `<span style="color:#ffe9a0">Radiance</span>: ${colors * (c.has('rosemed') ? 4 : 2)} to all`);
    }
    // shown just above the held pane, where the eye already is
    const cv = this.cardFor(inst.uid);
    const cy = cv ? cv.y - (L.card.h * cv.s) / 2 - 24 * u : L.lancet.y + L.lancet.h + 22 * u;
    if (html) this.seamPreview = { html, color, x: clamp(cv ? cv.x : slot.x + slot.w / 2, 100 * u, L.W - 100 * u), y: Math.max(L.lancet.y + L.lancet.h + 26 * u, cy) };
    // the seam itself glows
    if (seam.kind && slotI > 0 && Math.random() < this.adt * 20) {
      const x = slot.x - L.lancet.gap / 2;
      this.glows.spawn({ x, y: slot.y + slot.h / 2, s: slot.h, w: 0.16, c: hexRgb(color), a: 0.7, life: 0.2, kind: 0 });
    }
  }

  // ================================================================ title and end
  drawTitle(over) {
    const G = this.G, L = G.layout, u = L.u;
    const s = Math.min(L.W * 0.86, L.H * (L.mode === 'wide' ? 0.42 : over ? 0.4 : 0.46));
    const cx = L.W / 2, cy = L.mode === 'wide' ? L.H * 0.53 : over ? L.H * 0.52 : L.H * 0.47;
    const won = over && G.endInfo && G.endInfo.won;
    const lost = over && !won;
    const m = this.rose;
    m.visible = true;
    m.position.set(cx, -cy, 0);
    m.scale.set(s, s, 1);
    m.rotation.set(0, 0, this.anim * 0.03);
    const U = this.roseMat.uniforms;
    U.time.value = this.anim;
    U.light.value = lost ? 0.55 : 1.2 + 0.1 * Math.sin(this.anim * 0.8);
    U.desat.value = lost ? 0.7 : 0;
    U.crackAmt.value = lost ? 0.9 : 0;
    U.opacity.value = 0.95;
    U.tilt.value.set(Math.sin(this.anim * 0.3) * 0.2, Math.cos(this.anim * 0.23) * 0.1);
    // the rose pours light down onto the floor
    const lan = { x: cx - s * 0.32, y: cy - s * 0.3, w: s * 0.64, h: s * 0.6, slots: [] };
    for (let i = 0; i < 5; i++) lan.slots.push({ x: -1000, y: -1000, w: 1, h: 1 });
    this.setLancet(lan, cy + s * 0.15, L.H * 0.98);
    this.light.key = '';
    const g = this.light.ctx;
    g.globalAlpha = 1;
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.light.W, this.light.H);
    g.globalAlpha = lost ? 0.3 : 1;
    g.drawImage(this.roseCanvas, 0, 0, this.light.W, this.light.H);
    g.globalAlpha = 1;
    this.light.tex.needsUpdate = true;
    this.bgMat.uniforms.avgLight.value.setRGB(0.4, 0.3, 0.3);
    this.bgMat.uniforms.shade.value = 0;
    this.beamMat.uniforms.shade.value = 0;
    this.beamMat.uniforms.amt.value = lost ? 0.4 : 1.1;
    this.dustMat.uniforms.amt.value = 1.2;
    if (won && Math.random() < this.adt * 30) {
      const a = Math.random() * Math.PI * 2;
      const cols = [[1, 0.3, 0.35], [0.3, 0.5, 1], [1, 0.8, 0.3], [0.3, 0.9, 0.5]];
      this.glows.spawn({ x: cx + Math.cos(a) * s * 0.3, y: cy + Math.sin(a) * s * 0.3, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160 + 60, s: 9 * u, c: cols[(Math.random() * 4) | 0], a: 1, life: 1.6, kind: 2, drag: 0.6 });
    }
    if (lost && Math.random() < this.adt * 6) {
      this.shards.spawn(cx + (Math.random() - 0.5) * s * 0.8, cy - s * 0.2, (Math.random() - 0.5) * 60, 0, (6 + Math.random() * 8) * u, [0.5 + Math.random() * 0.5, 0.3, 0.4], L.H * 0.9, 3);
    }
  }

  // ================================================================ map
  mapArea() { return mapArea(this.G.layout); }
  drawMap() {
    const G = this.G, L = G.layout, run = G.run, u = L.u;
    const area = this.mapArea();
    const nodes = mapNodePositions(L, run);
    const key = run.seed + '|' + L.mode + '|' + (area.w | 0) + 'x' + (area.h | 0);
    if (key !== this.mapKey) {
      this.mapKey = key;
      const local = nodes.map((n) => ({ id: n.id, x: n.x - area.x, y: n.y - area.y, r: n.r, node: n.node }));
      const scale = Math.min(1, 900 / Math.max(area.w, area.h));
      const glass = makeMapGlass(area.w * scale, area.h * scale, local.map((n) => ({ ...n, x: n.x * scale, y: n.y * scale, r: n.r * scale })), L.mode === 'portrait');
      if (this.mapTex) this.mapTex.dispose();
      this.mapTex = dataTex(glass);
      this.mapMat.uniforms.map.value = this.mapTex;
    }
    const m = this.mapMesh;
    m.visible = true;
    m.position.set(area.x + area.w / 2, -(area.y + area.h / 2), 0);
    m.scale.set(area.w, area.h, 1);
    this.mapMat.uniforms.time.value = this.anim;
    this.mapMat.uniforms.light.value = 0.8;
    const avail = run.available();
    const reach = reachable(run);
    let i = 0;
    for (const n of nodes) {
      const nm = this.nodeMeshes[i++];
      if (!nm) break;
      const ti = NODE_ORDER.indexOf(n.type);
      uvRectFor(ti * 96, 0, 96, 96, 96 * NODE_ORDER.length, 96, nm.mat.uniforms.uvRect.value);
      const isAvail = avail.includes(n.id);
      const visited = n.node.visited;
      const here = run.pos === n.id;
      let s = n.r * 2 * (isAvail ? 1.1 + 0.06 * Math.sin(this.anim * 4 + n.id) : 1);
      nm.mesh.visible = true;
      nm.mesh.position.set(n.x, -n.y, 0);
      nm.mesh.scale.set(s, s, 1);
      const U = nm.mat.uniforms;
      U.light.value = visited ? 1.25 : isAvail ? 1.2 : reach.has(n.id) ? 0.8 : 0.42;
      U.desat.value = visited || isAvail ? 0 : reach.has(n.id) ? 0.25 : 0.75;
      U.time.value = this.anim;
      U.flash.value = isAvail ? 0.08 + 0.08 * Math.sin(this.anim * 4 + n.id) : 0;
      U.tilt.value.set(Math.sin(this.anim * 0.5 + n.id) * 0.2, 0);
      if (isAvail && Math.random() < this.adt * 3) this.glows.spawn({ x: n.x, y: n.y, s: n.r * 2.2, gs: n.r * 2, c: [1, 0.85, 0.5], a: 0.6, life: 0.8, kind: 1 });
      if (here && Math.random() < this.adt * 8) this.glows.spawn({ x: n.x, y: n.y, s: n.r * 3, c: [1, 0.8, 0.4], a: 0.5, life: 0.6, kind: 0 });
    }
    // sparks run along the leads from where you stand to where you can go
    const cur = run.pos !== null ? nodes.find((q) => q.id === run.pos) : null;
    if (cur && (!this.mapSparkT || this.anim - this.mapSparkT > 0.07)) {
      this.mapSparkT = this.anim;
      for (const id of avail) {
        const n = nodes.find((q) => q.id === id);
        if (!n) continue;
        const t = ((this.anim * 0.8 + id * 0.37) % 1);
        this.glows.spawn({ x: lerp(cur.x, n.x, t), y: lerp(cur.y, n.y, t), s: 16 * L.u, c: [1, 0.85, 0.5], a: 0.9 * Math.sin(t * Math.PI), life: 0.3, kind: 0 });
      }
    }
  }

  // ================================================================ rewards, shop, deck
  showCard(inst, r, order, opts = {}) {
    const key = 'd' + (opts.key || inst.uid);
    let cv = this.cards.find((q) => q.used && q.uid === key);
    if (!cv) { cv = this.newCard(key, inst, r.x + r.w / 2, r.y + r.h / 2 + 40, 0.9); if (!cv) return; cv.mode = 'display'; }
    cv.seen = this.frameNo;
    const dt = this.adt;
    const k = 1 - Math.exp(-14 * dt);
    const tx = r.x + r.w / 2, ty = r.y + r.h / 2 - (opts.lift || 0);
    cv.x += (tx - cv.x) * k; cv.y += (ty - cv.y) * k;
    const ts = (r.w / this.G.layout.card.w) * (opts.scale || 1);
    cv.vs += ((ts - cv.s) * 260 - cv.vs * 20) * dt; cv.s += cv.vs * dt;
    cv.rot += (0 - cv.rot) * k;
    cv.a = Math.min(opts.alpha === undefined ? 1 : opts.alpha, cv.a + dt * 5);
    cv.lift = opts.lift ? 0.6 : 0.15;
    cv.tiltY.x = Math.sin(this.anim * 0.9 + r.x * 0.01) * 0.06; cv.tiltX.x = 0;
    cv.setFace(this.tex.face(inst, null));
    cv.draw(this.G.layout.card.w, this.G.layout.card.h, order, opts.light || 1.08, opts.desat || 0, 0);
  }
  sweepDisplays() {
    for (const cv of this.cards) if (cv.used && cv.mode === 'display' && cv.seen !== this.frameNo) { cv.used = false; cv.mesh.visible = false; cv.shadow.visible = false; }
  }

  drawReward() {
    const G = this.G, L = G.layout, rw = G.reward;
    if (rw) {
      const rl = rewardLayout(L);
      rw.cards.forEach((id, i) => {
        const picked = rw.picked;
        const isPick = rw.pickedIdx === i;
        const r = rl.cards[i];
        const hover = G.pointer.type === 'mouse' && inRect(r, G.pointer.x, G.pointer.y);
        this.showCard({ id, up: false, uid: -100 - i }, r, 11 + i * 0.1, { key: 'rw' + G.runs + ':' + G.run.floor + ':' + i, lift: hover && !picked ? 10 * L.u : isPick ? 40 * L.u : 0, alpha: picked && !isPick ? 0.15 : 1, scale: hover ? 1.04 : 1 });
        if (!picked && Math.random() < this.adt * 2) this.glows.spawn({ x: r.x + r.w / 2, y: r.y + r.h / 2, s: r.h * 1.3, w: 0.8, c: hexRgb(GLASS[CARDS[id].color].lit), a: 0.25, life: 1.0, kind: 0 });
      });
    }
  }

  drawShop() {
    const G = this.G, L = G.layout, sh = G.shop;
    if (sh) {
      const sl = shopLayout(L);
      sh.cards.forEach((it, i) => {
        if (it.sold) return;
        const r = sl.cards[i];
        const sel = G.shopSel === i;
        this.showCard({ id: it.id, up: false, uid: -200 - i }, r, 11 + i * 0.1, { key: 'sh' + G.runs + ':' + G.run.floor + ':' + i, lift: sel ? 14 * L.u : 0, scale: sel ? 1.06 : 1, light: G.run.gold >= it.price ? 1.08 : 0.8, desat: G.run.gold >= it.price ? 0 : 0.4 });
      });
    }
  }

  drawDeck() {
    const G = this.G, L = G.layout, o = G.overlay;
    const sc = this.scrim;
    sc.visible = true;
    sc.position.set(L.W / 2, -L.H / 2, 0);
    sc.scale.set(L.W, L.H, 1);
    sc.material.uniforms.opacity.value = 0.86;
    const list = G.deckList();
    const g = deckGrid(L, list.length, o.scroll);
    if (o.scroll > g.maxScroll) o.scroll = g.maxScroll;
    for (let i = 0; i < list.length; i++) {
      const r = g.cells[i];
      if (r.y + r.h < g.top - 4 || r.y > g.bottom + 4) continue;
      const sel = o.sel === i;
      this.showCard(list[i], r, 21 + i * 0.001, { key: 'dk' + list[i].uid + ':' + (list[i].up ? 1 : 0), lift: sel ? 8 * L.u : 0, scale: sel ? 1.05 : 1 });
    }
  }

  drawVignette(id, r) {
    const t = this.vigTex.get(id);
    if (!t) return;
    this.vigMat.uniforms.map.value = t;
    const m = this.vig;
    m.visible = true;
    const s = Math.min(r.w, r.h);
    m.position.set(r.x + r.w / 2, -(r.y + r.h / 2), 0);
    m.scale.set(s, s, 1);
    this.vigMat.uniforms.time.value = this.anim;
    this.vigMat.uniforms.tilt.value.set(Math.sin(this.anim * 0.4) * 0.2, 0);
    this.vigMat.uniforms.light.value = 1.2;
  }
}

// ---------------------------------------------------------------- helpers
function reachable(run) {
  const out = new Set();
  const start = run.available();
  const stack = start.slice();
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    for (const n of run.node(id).next) stack.push(n);
  }
  return out;
}

function blendText(id, c) {
  switch (id) {
    case 'ember': return `${3 + (c.has('emberlens') ? 3 : 0)} to all`;
    case 'violet': return `Crack ${c.has('violet') ? 2 : 1}`;
    case 'briar': return `${2 + (c.has('briarpin') ? 2 : 0) + (c.has('seed') ? 1 : 0)} Ivy`;
    case 'halo': return `${4 + (c.has('gilthalo') ? 3 : 0)} Ward`;
    case 'tide': return `Heal ${2 + (c.has('shell') ? 2 : 0)}`;
    case 'bloom': return 'Draw 1';
  }
  return '';
}

const STATUS_ICON = { ivy: ['ivy', '#5cd070'], crack: ['crack', '#c08aff'], dim: ['moon', '#9aa0e8'], temper: ['hammer', '#ff8a6a'], thorns: ['thorn', '#b8d070'], soot: ['cloud', '#a09898'], shade: ['moon', '#8a7ab8'],
  pw_vigil: ['ward', '#8ec0ff'], pw_bastion: ['shield', '#6aa0ff'], pw_kindle: ['rose', '#ffcf4d'], pw_lantern: ['light', '#ffcf4d'], pw_wild: ['leaf', '#5cd070'], pw_moss: ['heart', '#5cd070'] };

function icon(g, name, x, y, s, color) {
  g.save();
  g.translate(x, y);
  g.scale(s / 24, s / 24);
  g.lineWidth = 2.6;
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(8,6,10,0.95)';
  g.stroke(iconPath(name));
  g.fillStyle = color;
  g.fill(iconPath(name), 'evenodd');
  g.restore();
}

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function outlinedText(g, text, x, y, px, color, align = 'center') {
  g.font = `bold ${px}px ${FONT}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(3, px * 0.22);
  g.strokeStyle = 'rgba(8,6,10,0.95)';
  g.strokeText(text, x, y);
  g.fillStyle = color;
  g.fillText(text, x, y);
}

function drawBar(g, W, H, hp, max, ward, st, u, marked) {
  const bh = 17 * u;
  const by = 3 * u;
  const bx = ward > 0 ? 22 * u : 4 * u;
  const bw = W - bx - 4 * u;
  // lead tube
  rr(g, bx - 2, by - 2, bw + 4, bh + 4, bh / 2 + 2);
  g.fillStyle = marked ? '#6a5422' : '#141016';
  g.fill();
  rr(g, bx, by, bw, bh, bh / 2);
  g.fillStyle = '#2a0c12';
  g.fill();
  const f = Math.max(0, Math.min(1, hp / max));
  if (f > 0) {
    rr(g, bx, by, Math.max(bh, bw * f), bh, bh / 2);
    const grd = g.createLinearGradient(0, by, 0, by + bh);
    grd.addColorStop(0, '#ff8a7a'); grd.addColorStop(0.45, '#d42a3a'); grd.addColorStop(1, '#7a0c18');
    g.fillStyle = grd;
    g.fill();
  }
  outlinedText(g, `${hp}/${max}`, bx + bw / 2, by + bh / 2 + 1, Math.max(13, 14 * u), '#fff6ea');
  if (ward > 0) {
    icon(g, 'shield', 0, by - 5 * u, 27 * u, '#4a7ae8');
    outlinedText(g, String(ward), 13.5 * u, by + bh / 2, Math.max(13, 13 * u), '#ffffff');
  }
  // statuses
  let x = 4 * u;
  const y = by + bh + 4 * u;
  for (const [k, n] of st) {
    const [ic, col] = k.startsWith('iris_') ? ['eye', GLASS[k.slice(5)].lit] : STATUS_ICON[k] || ['spark', '#fff'];
    icon(g, ic, x, y, 17 * u, col);
    outlinedText(g, String(n), x + 22 * u, y + 9 * u, Math.max(13, 13 * u), k.startsWith('iris_') ? col : '#fff', 'left');
    x += 40 * u;
    if (x > W - 30 * u) break;
  }
}

function drawIntentIcon(g, W, H, info, u) {
  const cx = W / 2, cy = H / 2;
  const kinds = info.kinds;
  const main = kinds[0] || 'buff';
  const col = { attack: '#ff6a5a', ward: '#6a9aff', buff: '#ffcf4d', debuff: '#c08aff', summon: '#ff8ac8' }[main];
  // glow
  const grd = g.createRadialGradient(cx - 10 * u, cy, 2, cx - 10 * u, cy, H * 0.7);
  grd.addColorStop(0, col + 'aa'); grd.addColorStop(1, col + '00');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const s = 36 * u;
  let x = info.dmg !== undefined ? cx - s * 1.15 : cx - (kinds.length * s * 0.85) / 2;
  const ic = { attack: 'sword', ward: 'shield', buff: 'up', debuff: 'crack', summon: 'summon' };
  if (info.dmg !== undefined) {
    icon(g, 'sword', x, cy - s / 2, s, '#ff7a6a');
    const txt = info.hits > 1 ? `${info.dmg}x${info.hits}` : String(info.dmg);
    outlinedText(g, txt, x + s + 2 * u, cy + 1, Math.max(17, 25 * u), '#fff2e0', 'left');
    // small extra icons
    let ex = W - 16 * u;
    for (const k of kinds.slice(1)) { icon(g, ic[k], ex - 8 * u, cy - 8 * u - 6 * u, 16 * u, { ward: '#6a9aff', buff: '#ffcf4d', debuff: '#c08aff', summon: '#ff8ac8' }[k]); ex -= 16 * u; }
  } else {
    for (const k of kinds) {
      icon(g, ic[k] || 'spark', x, cy - s / 2, s, { ward: '#6a9aff', buff: '#ffcf4d', debuff: '#c08aff', summon: '#ff8ac8' }[k] || '#fff');
      x += s * 0.85;
    }
  }
}

function drawPlayerPlate(g, W, H, hp, max, ward, st, u, hurt) {
  const bh = 24 * u;
  const by = 2 * u;
  const bx = 30 * u;
  const bw = W - bx - 4 * u;
  rr(g, bx - 3, by - 3, bw + 6, bh + 6, 8 * u);
  g.fillStyle = hurt ? '#7a1a1a' : '#100c12';
  g.fill();
  rr(g, bx, by, bw, bh, 6 * u);
  g.fillStyle = '#2a0c12';
  g.fill();
  const f = Math.max(0, Math.min(1, hp / max));
  if (f > 0) {
    rr(g, bx, by, Math.max(10, bw * f), bh, 6 * u);
    const grd = g.createLinearGradient(0, by, 0, by + bh);
    grd.addColorStop(0, '#ff9a8a'); grd.addColorStop(0.45, '#d42a3a'); grd.addColorStop(1, '#6a0a14');
    g.fillStyle = grd;
    g.fill();
    // leaded divisions every 10 health
    g.strokeStyle = 'rgba(20,10,14,0.55)';
    g.lineWidth = 1.5;
    for (let k = 10; k < max; k += 10) { const x = bx + (bw * k) / max; if (x < bx + bw * f) { g.beginPath(); g.moveTo(x, by + 2); g.lineTo(x, by + bh - 2); g.stroke(); } }
  }
  outlinedText(g, `${hp}/${max}`, bx + bw / 2, by + bh / 2 + 1, Math.max(14, 16 * u), '#fff6ea');
  icon(g, ward > 0 ? 'shield' : 'heart', 0, by - 4 * u, 32 * u, ward > 0 ? '#4a7ae8' : '#e83a4a');
  if (ward > 0) outlinedText(g, String(ward), 16 * u, by + 13 * u, Math.max(14, 15 * u), '#ffffff');
  let x = bx;
  const y = by + bh + 5 * u;
  for (const [k, n] of st) {
    const [ic, col] = STATUS_ICON[k] || ['spark', '#fff'];
    icon(g, ic, x, y, 17 * u, col);
    if (!k.startsWith('pw_') || n > 1) outlinedText(g, String(n), x + 20 * u, y + 9 * u, Math.max(13, 13 * u), '#fff', 'left');
    x += k.startsWith('pw_') && n <= 1 ? 24 * u : 40 * u;
    if (x > W - 24 * u) break;
  }
}

function drawLightOrb(g, W, H, light, max) {
  const cx = W / 2, cy = H / 2, r = Math.min(W, H) * 0.42;
  const on = light > 0;
  // rays
  g.save();
  g.translate(cx, cy);
  for (let i = 0; i < 12; i++) {
    g.rotate(Math.PI / 6);
    g.beginPath();
    g.moveTo(-r * 0.12, -r * 0.9); g.lineTo(0, -r * 1.18); g.lineTo(r * 0.12, -r * 0.9);
    g.closePath();
    g.fillStyle = on ? (i % 2 ? '#ffcf4d' : '#e8a317') : '#4a4450';
    g.fill();
    g.lineWidth = 1.5; g.strokeStyle = '#1a1208'; g.stroke();
  }
  g.restore();
  // leaded sun roundel
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#1a1208'; g.fill();
  const grd = g.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r * 0.92);
  if (on) { grd.addColorStop(0, '#fff6c8'); grd.addColorStop(0.45, '#f7b830'); grd.addColorStop(1, '#a05a06'); }
  else { grd.addColorStop(0, '#8a8490'); grd.addColorStop(1, '#2a2630'); }
  g.beginPath(); g.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
  g.fillStyle = grd; g.fill();
  g.strokeStyle = 'rgba(26,18,8,0.7)'; g.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.5); g.lineTo(cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9); g.stroke(); }
  g.beginPath(); g.arc(cx, cy, r * 0.5, 0, Math.PI * 2); g.stroke();
  outlinedText(g, `${light}/${max}`, cx, cy + 1, Math.max(15, r * 0.62), on ? '#fffbe8' : '#d0c8d0');
}
