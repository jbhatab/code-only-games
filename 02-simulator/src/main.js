// Boot, the fixed tick loop and the hooks the test rig uses.

import { Sim, DT } from './sim.js';
import { CameraRig } from './camera.js';
import { Input } from './input.js';
import { Bot } from './bot.js';
import { Hud } from './hud.js';
import { Audio } from './audio.js';
import { View } from './view.js';
import { stage } from './stage.js';

const params = new URLSearchParams(location.search);
const TEST = params.get('test') === '1';
const PHONE = (() => {
  try { return matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600; } catch (e) { return false; }
})();

class Game {
  constructor() {
    this.startAt = 0.8;
    this.phone = PHONE;
    this.sim = new Sim();
    this.camera = new CameraRig();
    this.input = new Input(this);
    this.bot = new Bot(this);
    this.audio = new Audio(this.sim);
    this.canvas = document.getElementById('c');
    this.view = new View(this.canvas, this);
    this.hud = new Hud(this);
    this.lastRenderTime = 0;
    this.scale = 1;
    this.frameMs = 16;
    this.slowT = 0; this.fastT = 0;
    this.ready = false;
  }

  async init() {
    const bar = document.querySelector('#load .bar i');
    await this.view.build((f) => { if (bar) bar.style.width = Math.round(f * 100) + '%'; });
    this.input.attach(this.canvas);
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('orientationchange', () => setTimeout(() => this.resize(), 60));
    if (window.visualViewport) visualViewport.addEventListener('resize', () => this.resize());
    document.addEventListener('keydown', (e) => this.key(e));
    // warm every shader before the title shows
    this.view.compile();
    this.render();
    const load = document.getElementById('load');
    if (load) load.remove();
    this.ready = true;
    window.GAME.ready = true;
    if (!TEST) {
      this.last = performance.now();
      this.acc = 0;
      requestAnimationFrame(() => this.frame());
    }
  }

  resize() {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    const maxDpr = PHONE ? 1.5 : 2;
    this.baseDpr = Math.min(devicePixelRatio || 1, maxDpr);
    this.hud.layout(w, h);
    this.camera.resize(w, h, this.hud.margins());
    this.view.resize(w, h, this.baseDpr * this.scale);
  }

  key(e) {
    if (e.key === 'b' && e.ctrlKey) this.bot.setOn(!this.bot.on);
    if ((e.key === 'Enter' || e.key === ' ') && this.sim.phase === 'title') { this.onUserGesture(); this.startGame(); }
    else if ((e.key === 'Enter' || e.key === ' ') && this.sim.phase === 'over') { this.onUserGesture(); this.restart(); }
    else if (e.key === 'Enter' && this.sim.phase === 'play' && this.sim.sub === 'break') this.hud.pressContinue();
    else if (e.key >= '1' && e.key <= '3' && this.sim.phase === 'play' && this.sim.sub === 'break') { const id = this.sim.offers[+e.key - 1]; if (id) this.hud.tryBuy(id); }
    if (e.key === 'm') { const m = this.audio.toggle(); void m; }
  }

  onUserGesture() { this.audio.unlock(); }
  onEmptyTap() {}
  onWaveContinue() {}

  startGame() {
    if (this.sim.phase === 'play') return;
    this.sim.start(1 + Math.floor(Math.random() * 1000));
    this.hud.coinsShown = 0;
  }
  restart() {
    this.sim.reset(this.sim.seed + 1);
    this.sim.start(this.sim.seed + 1);
    this.hud.coinsShown = 0;
  }

  tick() {
    this.input.tick();
    this.bot.tick(DT);
    this.sim.tick(DT);
    this.view.tick(DT);
    this.sim.events.drain((e) => { this.hud.onEvent(e); this.audio.onEvent(e); this.view.onEvent(e); });
    this.audio.tick(DT);
  }

  step(seconds) {
    const n = Math.max(0, Math.round(seconds * 60));
    for (let i = 0; i < n; i++) this.tick();
  }

  render() {
    const last = this.lastRenderTick == null ? this.tickCount : this.lastRenderTick;
    const raw = Math.max(0, this.tickCount - last) / 60;
    this.lastRenderTick = this.tickCount;
    this.view.render(Math.min(0.25, raw));
    this.hud.render(raw || 1 / 60);
  }

  frame() {
    // the rAF timestamp can lag behind performance.now(), so the loop keeps its own clock
    const now = performance.now();
    const dt = Math.max(0, Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    this.acc += dt;
    let n = 0;
    while (this.acc >= DT && n < 6) { this.tick(); this.acc -= DT; n++; }
    if (n >= 6) this.acc = 0;
    const t0 = performance.now();
    this.render();
    this.adapt(dt * 1000, performance.now() - t0);
    requestAnimationFrame(() => this.frame());
  }

  // lower the render scale when frames run slow, raise it again when there is headroom
  adapt(frameMs) {
    this.frameMs = this.frameMs * 0.92 + frameMs * 0.08;
    if (this.frameMs > 21) { this.slowT += frameMs; this.fastT = 0; } else if (this.frameMs < 15) { this.fastT += frameMs; this.slowT = 0; } else { this.slowT = 0; this.fastT = 0; }
    if (this.slowT > 1200 && this.scale > 0.55) { this.scale = Math.max(0.55, this.scale * 0.86); this.slowT = 0; this.view.resize(innerWidth, innerHeight, this.baseDpr * this.scale); }
    if (this.fastT > 4000 && this.scale < 1) { this.scale = Math.min(1, this.scale * 1.08); this.fastT = 0; this.view.resize(innerWidth, innerHeight, this.baseDpr * this.scale); }
  }

  state() {
    const s = this.sim;
    return {
      phase: s.phase, time: +s.time.toFixed(2), score: s.score(), over: s.phase === 'over',
      sub: s.sub, wave: s.wave, clock: `${s.clockH}:${String(s.clockM).padStart(2, '0')}`, result: s.result,
      coins: s.coins, takings: s.takings, tips: s.tips, served: s.served, perfect: s.perfect, walkouts: s.walkouts,
      lanterns: s.lanterns, seated: s.seatedCount(), queue: s.queue.length, queueLeft: s.queueLeft, refused: s.refused,
      upgrades: Object.keys(s.up), stars: s.phase === 'over' ? s.stars() : 0, avgQuality: s.servedLog.length ? Math.round(s.servedLog.reduce((a, b) => a + b, 0) / s.servedLog.length) : 0,
      scale: this.scale,
    };
  }

  stats() {
    const i = this.view.renderer.info.render;
    return { calls: i.calls, triangles: i.triangles };
  }

  scene(name) { stage(this, name); }
}

const game = new Game();
game.tickCount = 0;
const origTick = game.tick.bind(game);
game.tick = () => { game.tickCount++; origTick(); };

window.GAME = {
  ready: false,
  startAt: game.startAt,
  start: () => { game.startGame(); },
  step: (s) => game.step(s),
  render: () => game.render(),
  bot: (on) => game.bot.setOn(on),
  state: () => game.state(),
  stats: () => game.stats(),
  scene: (name) => game.scene(name),
};
window.__game = game;
game.init().catch((e) => { console.error('init failed', e); });

// a compact snapshot for debugging balance from the rig (eval __dbg())
window.__dbg = () => {
  const s = game.sim;
  return {
    t: +s.time.toFixed(1), wave: s.wave, sub: s.sub, served: s.served, walk: s.walkouts,
    cust: s.customers.filter((c) => c.present).map((c) => [c.def.id, c.state, c.seat, Math.round(c.patience), (c.order.cat ? 'cat' : c.order.broth) + ':' + c.order.tops.join('+')]),
    bowls: s.spotBowl.map((b) => b && [b.id, b.where, b.noodles ? 'N' : '-', b.broth, +b.fill.toFixed(2), Object.keys(b.top).filter((k) => b.has(k)).join('+'), b.mixed ? 'MIX' : '']),
    baskets: s.baskets.map((b) => [b.on, b.state, b.portion, +b.t.toFixed(1)]),
    assign: [...game.bot.assign], steps: game.bot.steps.length, si: game.bot.si, hand: s.hand.kind, pile: s.board.pile, slices: s.board.slices,
  };
};

// triangle counts per mesh, biggest first (eval __tris())
window.__tris = () => {
  const out = [];
  game.view.scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    const g = o.geometry;
    const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const n = o.isInstancedMesh ? o.count : (g.isInstancedBufferGeometry ? g.instanceCount : 1);
    out.push([o.name || o.material.type + (o.isInstancedMesh ? ':I' : ''), Math.round(t), n, Math.round(t * n)]);
  });
  return out.sort((a, b) => b[3] - a[3]).slice(0, 25);
};

// balance: play whole nights with a slower or faster bot and report how each one ended (eval __night(0.5, 0.7, 2))
window.__night = (speed, think, runs = 1) => {
  const out = [];
  for (let r = 0; r < runs; r++) {
    game.restart();
    game.bot.speed = speed; game.bot.think = think; game.bot.setOn(true);
    let t = 0;
    while (t < 900 && game.sim.phase !== 'over') { game.tick(); t += 1 / 60; }
    const s = game.state();
    out.push([s.result, Math.round(t), s.score, s.served, s.walkouts, s.lanterns, s.stars]);
  }
  game.bot.speed = 1; game.bot.think = 0;
  return out;
};
