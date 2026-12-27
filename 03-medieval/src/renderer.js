// Draws one frame of the current moment: the book, the pop ups, the armies, the ink and effects.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Book } from './book.js';
import { Popups } from './popups.js';
import { SoldierLayer } from './soldiers.js';
import { EngineLayer } from './engines.js';
import { Missiles, Particles, InkLayer, Badges } from './fx.js';
import { paintPage } from './paint.js';
import { World } from './world.js';
import { BATTLES } from './battles.js';
import { TURN } from './game.js';
import { PAL, T_INF, T_ARCH, T_CAV, T_CREW } from './config.js';
import { R_FORMED, R_GONE, O_ATTACK } from './sim.js';
import { clamp, hexToRgb } from './util.js';

const TEAM_RGB = [hexToRgb(PAL.lapis), hexToRgb(PAL.vermilion)];

export class Renderer {
  constructor(canvas, game, view, opts) {
    this.game = game;
    this.view = view;
    this.phone = opts.phone;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.test });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.94;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    this.r = r;
    this.maxDpr = this.phone ? 1.5 : 2;
    this.scale = 1;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#120c07');

    // light: a warm window high to the left
    const sun = new THREE.DirectionalLight('#fff0d8', 2.7);
    sun.position.set(-11, 22, 10);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    const sm = this.phone ? 1536 : 2048;
    sun.shadow.mapSize.set(sm, sm);
    const sc = sun.shadow.camera;
    sc.left = -20; sc.right = 20; sc.top = 15; sc.bottom = -15; sc.near = 4; sc.far = 60;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.025;
    // shadows are drawn only from layer 1, so cheap stand ins can cast them in place of the real thing
    sc.layers.set(1);
    this.scene.add(sun, sun.target);
    this.sun = sun;
    const hemi = new THREE.HemisphereLight('#fff4e0', '#5a4126', 0.75);
    this.scene.add(hemi);
    // a cool fill from the other side so shadows are not dead
    const fill = new THREE.DirectionalLight('#b8c8ff', 0.35);
    fill.position.set(12, 8, -6);
    this.scene.add(fill);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const W = game.world;
    this.book = new Book(this.scene, W);
    this.popups = new Popups(this.scene, W);
    this.soldiers = new SoldierLayer(this.scene, game.sim, W);
    this.engines = new EngineLayer(this.scene, game.sim, W);
    this.missiles = new Missiles(this.scene, game.sim, W);
    this.particles = new Particles(this.scene);
    this.ink = new InkLayer(this.scene, W);
    this.badges = new Badges(this.scene);
    this.evRead = 0;
    this.lastTime = 0;
    this.builtSpread = -1;
    this.tmpPts = new Float32Array(512);
    this.stats = { calls: 0, triangles: 0 };
    this.audio = null;
  }

  // Paint every spread's pages up front.
  paintSpreads() {
    const W = new World();
    for (let i = 0; i < BATTLES.length; i++) {
      W.clear();
      BATTLES[i].world(W);
      const mk = (side) => {
        const p = paintPage(i, side, BATTLES[i], W);
        const map = new THREE.CanvasTexture(p.color);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = this.r.capabilities.getMaxAnisotropy ? Math.min(8, this.r.capabilities.getMaxAnisotropy()) : 4;
        const mask = new THREE.CanvasTexture(p.mask);
        return { map, mask };
      };
      const L = mk('L'), R = mk('R');
      // the back of the turning page shows the left page mirrored across the spine
      const Lflip = { map: L.map.clone(), mask: L.mask.clone() };
      for (const t of [Lflip.map, Lflip.mask]) { t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1; t.needsUpdate = true; }
      this.book.addSpread({ L, R, Lflip });
    }
    this.book.show(0);
  }

  setSize(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr) * this.scale;
    this.r.setPixelRatio(dpr);
    this.r.setSize(w, h, false);
  }

  setScale(s) {
    this.scale = clamp(s, 0.5, 1);
    this.setSize(this.view.width, this.view.height);
  }

  // Everything that casts a shadow joins the shadow layer (the soldiers' stand ins are already there).
  shadowLayers() {
    this.scene.traverse((o) => { if (o.castShadow && !o.isLight) o.layers.enable(1); });
  }

  // Compile every shader before play so nothing hitches.
  warm() {
    const g = this.game;
    const saved = this.popups.spread;
    // build the castle spread once so its materials compile too
    const oldRise = g.world.rise;
    this.popups.build(0);
    for (const m of this.soldiers.meshes) m.count = Math.max(1, m.count);
    for (const m of this.soldiers.shadows) m.count = Math.max(1, m.count);
    this.shadowLayers();
    this.book.turnFront.visible = this.book.turnBack.visible = true;
    this.r.compile(this.scene, this.view.camera);
    this.book.turnFront.visible = this.book.turnBack.visible = false;
    g.world.rise = oldRise;
    this.builtSpread = -1;
    if (saved >= 0) { this.popups.build(saved); this.shadowLayers(); }
  }

  spawnFromEvents(time) {
    const s = this.game.sim, P = this.particles, W = this.game.world;
    const head = s.evHead;
    if (head - this.evRead > s.events.length) this.evRead = head - s.events.length;
    for (; this.evRead < head; this.evRead++) {
      const e = s.events[this.evRead % s.events.length];
      if (time - e.t > 2) continue;
      const y = W.height(e.x, e.z);
      if (this.audio) this.audio.event(e, this.game);
      switch (e.k) {
        case 'death': {
          const c = TEAM_RGB[e.a];
          for (let k = 0; k < 3; k++) P.spawn(3, e.x, y + 0.3, e.z, (Math.random() - 0.5) * 1.6, 1.4 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6, 0.9, 0.09, 0.07, Math.random() * 6, c[0], c[1], c[2], 1, e.t);
          P.spawn(0, e.x, y + 0.08, e.z, 0, 0.25, 0, 0.8, 0.25, 0.6, 0, 0.82, 0.74, 0.6, 0.35, e.t);
          break;
        }
        case 'clash':
          if (Math.random() < 0.6) P.spark(e.x, y + 0.35, e.z, (Math.random() - 0.5) * 1.5, 0.8 + Math.random(), (Math.random() - 0.5) * 1.5, 0.25, 0.22, 0.05, 1, 0.85, 0.45, 1, e.t);
          break;
        case 'arrowHit':
          P.spawn(3, e.x, y + 0.3, e.z, (Math.random() - 0.5), 1, (Math.random() - 0.5), 0.6, 0.06, 0.05, Math.random() * 6, 0.95, 0.9, 0.8, 1, e.t);
          break;
        case 'impact': case 'brace': {
          this.view.addShake(e.k === 'impact' ? 0.05 : 0.03);
          for (let k = 0; k < 2; k++) P.spawn(4, e.x + (Math.random() - 0.5) * 0.4, y + 0.1, e.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.6, 0.4, (Math.random() - 0.5) * 0.6, 1.1, 0.35, 0.9, Math.random() * 6, 0.78, 0.7, 0.55, 0.45, e.t);
          for (let k = 0; k < 3; k++) P.spark(e.x, y + 0.4, e.z, (Math.random() - 0.5) * 2.5, 1 + Math.random() * 1.5, (Math.random() - 0.5) * 2.5, 0.3, 0.25, 0.05, 1, 0.82, 0.4, 1, e.t);
          break;
        }
        case 'stoneHit': {
          // a stone that only ploughs the meadow thumps; one that lands on men or stone jolts
          this.view.addShake(e.a || e.b ? 0.35 : 0.12);
          P.spawn(1, e.x, y + 0.02, e.z, 0, 0, 0, 25, 0.6, 1.3, Math.random() * 6, 0.17, 0.12, 0.08, 0.7, e.t, true);
          P.spawn(7, e.x, y + 0.025, e.z, 0, 0, 0, 25, 0.9, 1.5, Math.random() * 6, 0.17, 0.12, 0.08, 0.55, e.t, true);
          for (let k = 0; k < 7; k++) {
            const a = Math.random() * 6.28, sp = 0.6 + Math.random() * 1.6;
            P.spawn(4, e.x, y + 0.2, e.z, Math.cos(a) * sp, 0.6 + Math.random() * 0.8, Math.sin(a) * sp, 1.6 + Math.random(), 0.5, 1.6, Math.random() * 6, 0.8, 0.72, 0.58, 0.55, e.t);
          }
          for (let k = 0; k < 8; k++) {
            const a = Math.random() * 6.28, sp = 1 + Math.random() * 2.5;
            P.spawn(6, e.x, y + 0.2, e.z, Math.cos(a) * sp, 2 + Math.random() * 2.5, Math.sin(a) * sp, 1.1, 0.16, 0.12, Math.random() * 6, 0.55, 0.42, 0.3, 1, e.t);
          }
          P.spawn(5, e.x, y + 0.05, e.z, 0, 0, 0, 0.5, 0.4, 3.2, 0, 0.98, 0.9, 0.7, 0.5, e.t, true);
          break;
        }
        case 'wallHit': case 'wallBreak': case 'wallChip': {
          const big = e.k === 'wallBreak';
          if (e.k !== 'wallChip') this.view.addShake(big ? 0.7 : 0.3);
          const n = big ? 22 : e.k === 'wallChip' ? 1 : 8;
          for (let k = 0; k < n; k++) {
            const zz = e.z + (Math.random() - 0.5) * (big ? 3 : 1);
            P.spawn(4, e.x + (Math.random() - 0.5) * 0.6, y + 0.3 + Math.random() * 1.2, zz, (Math.random() - 0.7) * 1.2, 0.3 + Math.random() * 0.6, (Math.random() - 0.5) * 1.2, 2 + Math.random() * 1.5, 0.6, big ? 2.4 : 1.4, Math.random() * 6, 0.86, 0.8, 0.68, 0.55, e.t);
          }
          if (e.k !== 'wallChip') for (let k = 0; k < (big ? 18 : 6); k++) P.spawn(6, e.x - 0.3, y + 1, e.z + (Math.random() - 0.5) * 2, -1 - Math.random() * 2, 1 + Math.random() * 2, (Math.random() - 0.5) * 2, 1.2, 0.2, 0.14, Math.random() * 6, 0.72, 0.66, 0.55, 1, e.t);
          break;
        }
        case 'stoneLaunch':
          for (let k = 0; k < 3; k++) P.spawn(4, e.x + (Math.random() - 0.5), y + 0.1, e.z + (Math.random() - 0.5), 0, 0.3, 0, 1.2, 0.3, 0.9, 0, 0.8, 0.72, 0.58, 0.4, e.t);
          break;
        case 'engineDown':
          this.view.addShake(0.2);
          for (let k = 0; k < 12; k++) P.spawn(6, e.x, y + 0.6, e.z, (Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3, 1.2, 0.22, 0.16, Math.random() * 6, 0.55, 0.38, 0.22, 1, e.t);
          break;
        case 'rout': {
          // a puff of white paper, the flag of a broken unit
          for (let k = 0; k < 6; k++) P.spawn(3, e.x + (Math.random() - 0.5) * 2, y + 0.6, e.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5), 1.5, (Math.random() - 0.5), 1.2, 0.1, 0.08, 0, 1, 0.97, 0.9, 1, e.t);
          break;
        }
        case 'charge':
          break;
      }
    }
  }

  drawInk(time) {
    const g = this.game, I = this.ink, inp = g.input, s = g.sim;
    I.begin();
    if (g.phase === 'play' && g.sub !== 'turn') {
      // selected regiments: gold brackets round their ground
      for (const R of s.regs) {
        if (!R.selected || R.state !== R_FORMED || R.alive <= 0) continue;
        this.bracket(R, '#f4c445', 0.95, 0.085);
        // where they are going
        if (R.moving && R.order !== O_ATTACK) {
          const p = this.tmpPts;
          p[0] = R.cx; p[1] = R.cz; p[2] = R.mx; p[3] = R.mz;
          I.color('#f0c24a', 0.55).line(p, 2, 0.04, 2.5);
        }
      }
      // the stroke being drawn now, in lapis ink
      if (inp && inp.strokeN > 1 && inp.strokeActive) {
        I.color(PAL.lapisDeep, 0.85).line(inp.stroke, inp.strokeN, 0.11);
        const n = inp.strokeN;
        const x0 = inp.stroke[0], z0 = inp.stroke[1], x1 = inp.stroke[(n - 1) * 2], z1 = inp.stroke[(n - 1) * 2 + 1];
        I.color(PAL.gold, 0.9).ring(x1, z1, 0.22, 0.05);
        I.color(PAL.gold, 0.6).ring(x0, z0, 0.16, 0.04);
      }
      // recent commands fade out
      if (inp) {
        for (const m of inp.marks) {
          const age = g.time - m.t;
          const a = clamp(1 - age / (m.kind === 'line' ? 1.6 : 1.1), 0, 1);
          if (a <= 0) continue;
          if (m.kind === 'line') {
            I.color(PAL.lapisDeep, 0.8 * a).line(m.pts, m.pts.length / 2, 0.1);
          } else if (m.kind === 'arrow') {
            const p = this.tmpPts;
            const mx = (m.x0 + m.x1) / 2, mz = (m.z0 + m.z1) / 2;
            const dx = m.x1 - m.x0, dz = m.z1 - m.z0;
            const bend = 0.18;
            for (let k = 0; k <= 12; k++) {
              const t = k / 12;
              const ox = -dz * bend * Math.sin(Math.PI * t), oz = dx * bend * Math.sin(Math.PI * t);
              p[k * 2] = m.x0 + dx * t + ox; p[k * 2 + 1] = m.z0 + dz * t + oz;
            }
            const col = m.sweep ? PAL.vermilion : PAL.lapisDeep;
            I.color(col, 0.85 * a).line(p, 13, m.sweep ? 0.16 : 0.09);
            I.color(col, 0.9 * a).head(m.x1, m.z1, dx - (-dz * bend) * 0, dz, m.sweep ? 0.55 : 0.35);
          } else if (m.kind === 'tap') {
            I.color(PAL.lapisDeep, 0.8 * a).ring(m.x, m.z, 0.25 + age * 0.6, 0.05);
          }
        }
      }
      // the Count's flanking ride, drawn as a red dotted warning
      for (const f of g.ai.flankNotes) {
        const age = s.time - f.t;
        if (age > 5 || age < 0) continue;
        const a = clamp(1.2 - age / 5, 0, 1);
        const p = this.tmpPts;
        const n = f.path.length / 2;
        // a smooth curve through the points
        let k = 0;
        for (let i = 0; i < n - 1; i++) {
          for (let j = 0; j < 6; j++) {
            const t = j / 6;
            p[k * 2] = f.path[i * 2] + (f.path[i * 2 + 2] - f.path[i * 2]) * t;
            p[k * 2 + 1] = f.path[i * 2 + 1] + (f.path[i * 2 + 3] - f.path[i * 2 + 1]) * t;
            k++;
          }
        }
        p[k * 2] = f.path[(n - 1) * 2]; p[k * 2 + 1] = f.path[(n - 1) * 2 + 1]; k++;
        I.color(PAL.vermilion, 0.85 * a).line(p, k, 0.11, 2.2, 0.05, false);
        const dx = p[(k - 1) * 2] - p[(k - 2) * 2], dz = p[(k - 1) * 2 + 1] - p[(k - 2) * 2 + 1];
        I.color(PAL.vermilion, 0.9 * a).head(p[(k - 1) * 2], p[(k - 1) * 2 + 1], dx, dz, 0.6);
      }
      // the keep yard to hold
      const C = g.world.capture;
      if (C && g.capture > 0) I.color(PAL.lapis, 0.9).ring(C.x, C.z, C.r + 0.15, 0.12, g.capture, 0, -Math.PI / 2);
      // first battle: a ghost line shows where to draw
      if (g.battle === 0 && g.sub !== 'won' && inp && inp.lastCmd < 0 && g.phase === 'play') {
        // a quill draws it again and again: a gold nib leads a bold dashed stroke down the page
        const t = (time * 0.45) % 1;
        const p = this.tmpPts;
        const len = Math.min(1, t * 1.5);
        const fade = 1 - clamp((t - 0.8) * 5, 0, 1);
        const n = 20;
        const zt = -6.5 + 13 * len;
        for (let k = 0; k < n; k++) { p[k * 2] = -4 + Math.sin(k * 0.7) * 0.04; p[k * 2 + 1] = -6.5 + (zt + 6.5) * (k / (n - 1)); }
        if (len > 0.02) I.color(PAL.lapisDeep, 0.85 * fade).line(p, n, 0.17, 2.4, 0.05, false);
        I.color(PAL.gold, 0.95 * fade).ring(-4, zt, 0.22, 0.09);
        I.color(PAL.lapisDeep, 0.6 * fade).ring(-4, zt, 0.42 + Math.sin(time * 6) * 0.05, 0.05);
      }
    }
    I.end();
  }

  bracket(R, col, a, w) {
    const s = this.game.sim;
    const hw = s.width(R) / 2 + 0.35, hd = s.depth(R) / 2 + 0.35;
    const rx = -R.fz, rz = R.fx;
    const p = this.tmpPts;
    const L = Math.min(0.7, hw * 0.6);
    for (let c = 0; c < 4; c++) {
      const sx = c === 0 || c === 3 ? -1 : 1, sz = c < 2 ? 1 : -1;
      const cx = R.ax + rx * hw * sx + R.fx * hd * sz, cz = R.az + rz * hw * sx + R.fz * hd * sz;
      p[0] = cx - rx * sx * L; p[1] = cz - rz * sx * L;
      p[2] = cx; p[3] = cz;
      p[4] = cx - R.fx * sz * L; p[5] = cz - R.fz * sz * L;
      // a dark under stroke so the gold reads on pale paper
      this.ink.color(PAL.ink, a * 0.45).line(p, 3, w * 1.9, 0, 0.045, false);
      this.ink.color(col, a).line(p, 3, w, 0, 0.05, false);
    }
  }


  render(dt) {
    const g = this.game, view = this.view, time = g.time;
    view.titleBlend = g.phase === 'title' ? 1 : clamp(1 - g.time * 1.1, 0, 1);
    view.apply(dt);
    // pages and the page turn
    if (g.sub === 'turn' && g.turnT >= TURN.fold && g.turnT < TURN.fold + TURN.curl) {
      const p = (g.turnT - TURN.fold) / TURN.curl;
      this.book.turn(g.spread, g.nextSpread, p);
    } else {
      const sp = g.sub === 'turn' && g.turnT >= TURN.fold + TURN.curl ? g.nextSpread : g.spread;
      this.book.show(g.sub === 'turn' && g.turnT < TURN.fold ? g.spread : sp);
    }
    // the pop ups follow whichever battle is laid out in the world
    if (this.builtSpread !== g.battle || this.builtStamp !== g.sim._deployStamp) {
      this.popups.build(g.battle);
      this.shadowLayers();
      this.builtSpread = g.battle;
      this.builtStamp = g.sim._deployStamp;
    }
    this.popups.update(g, dt, time);
    this.spawnFromEvents(time);
    this.soldiers.update(g, view, time);
    this.engines.update(g, time);
    this.missiles.update(time, this.particles);
    this.particles.update(time, view.camera);
    this.drawInk(time);
    this.badges.update(g.sim, g.world, view, time, g);
    const info = this.r.info;
    info.reset();
    this.r.render(this.scene, view.camera);
    this.stats.calls = info.render.calls;
    this.stats.triangles = info.render.triangles;
  }
}
