// Boot: build everything, wire the input, run the loop and expose the test hooks.
import { Game } from './game.js';
import { View } from './view.js';
import { Input } from './input.js';
import { Bot } from './bot.js';
import { Hud } from './hud.js';
import { Renderer } from './renderer.js';
import { Audio } from './audio.js';
import { TICK } from './config.js';
import { storageGet, storageSet, clamp } from './util.js';
import { stage } from './scenes.js';

const params = new URLSearchParams(location.search);
const TEST = params.get('test') === '1';
const phone = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || Math.min(screen.width, screen.height) < 600;

const canvas = document.getElementById('c');
const game = new Game();
const view = new View(game.world);
const input = new Input(game, view);
game.input = input;
const bot = new Bot(game, input, view);
game.bot = bot;
const audio = new Audio();
let renderer = null, hud = null;
let paused = false;
let soundOn = storageGet('marginalia.sound', '1') !== '0';
audio.setMuted(!soundOn);

const hooks = {
  start() { startGame(); },
  restart() { paused = false; hud.showPause(false); startGame(); },
  pause(on) { if (game.phase !== 'play') on = false; paused = on; hud.showPause(on); audio.setPaused(on); },
  toggleSound() { soundOn = !soundOn; audio.setMuted(!soundOn); storageSet('marginalia.sound', soundOn ? '1' : '0'); hud.setSound(soundOn); },
  unlockAudio() { audio.unlock(); },
};

function startGame() {
  if (game.phase === 'play') return;
  game.start();
  view.reset();
  input.selectAll(false);
  audio.cue('start');
  syncLayout();
}

// the bars appear when play starts, so the page framing changes with the phase
let layoutPhase = '';
function syncLayout() {
  if (!hud) return;
  if (layoutPhase === game.phase) return;
  layoutPhase = game.phase;
  hud.update();
  resize();
}

function insets() {
  const p = document.getElementById('probe');
  const cs = getComputedStyle(p);
  return {
    top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0,
  };
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  if (hud) hud.layout(view);
  view.resize(w, h, insets());
  if (renderer) renderer.setSize(w, h);
}

// ---- pointer and keys ------------------------------------------------------------------------------
function bindInput() {
  // a mouse drags the page with the right or middle button; the left button gives orders
  let panId = -1, panX = 0, panY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    audio.unlock();
    if (game.phase === 'title') { startGame(); return; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture refused */ }
    if (e.pointerType === 'mouse' && e.button !== 0) { panId = e.pointerId; panX = e.clientX; panY = e.clientY; return; }
    input.down(e.pointerId, e.clientX, e.clientY, performance.now());
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId === panId) { view.panBy(e.clientX - panX, e.clientY - panY); panX = e.clientX; panY = e.clientY; return; }
    input.move(e.pointerId, e.clientX, e.clientY, performance.now());
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId === panId) { panId = -1; return; }
    input.up(e.pointerId, e.clientX, e.clientY, performance.now());
  });
  canvas.addEventListener('pointercancel', (e) => input.cancel(e.pointerId));
  canvas.addEventListener('lostpointercapture', (e) => { if (input.ptrs.has(e.pointerId)) input.cancel(e.pointerId); });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX, e.clientY); }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === ' ' || e.key === 'p' || e.key === 'P') { e.preventDefault(); hooks.pause(!paused); return; }
    if (e.key === 'm' || e.key === 'M') { hooks.toggleSound(); return; }
    if (e.key === 'Enter' && game.phase !== 'play') { audio.unlock(); startGame(); return; }
    if (input.key(e.key)) e.preventDefault();
  });
  let pending = false;
  const onResize = () => { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; resize(); }); };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => { if (document.hidden && game.phase === 'play') hooks.pause(true); });
}

// ---- the loop ------------------------------------------------------------------------------------
let last = 0, acc = 0, slow = 0, fast = 0, ema = 16.7;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = last ? (now - last) / 1000 : TICK;
  last = now;
  if (dt > 0.25) dt = 0.25;
  if (!paused) {
    acc += dt;
    let n = 0;
    while (acc >= TICK && n < 6) { game.tick(); acc -= TICK; n++; }
    if (n === 6) acc = 0;
  }
  syncLayout();
  renderer.render(paused ? 0 : dt);
  hud.update();
  audio.update(game, dt);
  // adapt the render scale to keep sixty frames
  ema = ema * 0.94 + dt * 1000 * 0.06;
  if (ema > 19.5) { slow += dt; fast = 0; } else if (ema < 14) { fast += dt; slow = 0; } else { slow = 0; fast = 0; }
  if (slow > 1.0 && renderer.scale > 0.55) { renderer.setScale(renderer.scale - 0.1); slow = 0; ema = 16.7; }
  if (fast > 4.0 && renderer.scale < 1) { renderer.setScale(renderer.scale + 0.05); fast = 0; }
}

// ---- hooks for the test rig --------------------------------------------------------------------------
window.GAME = {
  ready: false,
  get startAt() { return hud ? hud.startAt() : 0.62; },
  start() { audio.unlock(); startGame(); },
  step(seconds) {
    const n = Math.max(0, Math.round(seconds / TICK));
    for (let i = 0; i < n; i++) game.tick();
  },
  render() { syncLayout(); renderer.render(TICK); hud.update(); },
  bot(on) { bot.set(on); },
  state() { return game.state(); },
  stats() { return { calls: renderer.stats.calls, triangles: renderer.stats.triangles }; },
  scene(name) {
    view.reset();
    const f = stage(name, game, bot, input);
    if (f) { view.zoom = f.zoom; view.pan.set(f.x - view.baseTarget.x, f.z - view.baseTarget.z); }
    syncLayout();
    renderer.evRead = Math.max(0, game.sim.evHead - 200);
  },
};

function wireSound() {
  input.on((t) => audio.ui(t));
  game.on((t, d) => {
    if (t === 'won') audio.cue('won');
    else if (t === 'lost') audio.cue('lost');
    else if (t === 'turn') { audio.cue('turn'); view.reset(); }
    else if (t === 'over' && d) audio.cue('victory');
    else if (t === 'note') audio.cue(d === 'warn' ? 'warn' : 'note');
  });
  // pan each sound by where it lands on screen
  const sp = [0, 0];
  audio.panFn = (x, z) => {
    view.toScreen(x, 0, z, sp);
    return ((sp[0] / Math.max(1, view.width)) * 2 - 1) * 0.8;
  };
}

function boot() {
  renderer = new Renderer(canvas, game, view, { phone, test: TEST });
  renderer.audio = audio;
  hud = new Hud(document.getElementById('hud'), game, input, hooks);
  hud.setSound(soundOn);
  bindInput();
  wireSound();
  renderer.paintSpreads();
  resize();
  renderer.warm();
  renderer.render(TICK);
  hud.update();
  // a second layout once the HUD has real sizes
  resize();
  if (TEST) document.body.classList.add('test');
  window.__marg = {
    game, view, renderer, input, bot, hud, audio,
    // triangles per visible mesh, for tuning the budget
    tris() {
      const out = {};
      renderer.scene.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        const g = o.geometry;
        let t = (g.index ? g.index.count : g.attributes.position.count) / 3;
        if (g.drawRange && g.drawRange.count !== Infinity) t = Math.min(t, g.drawRange.count / 3);
        const n = o.isInstancedMesh ? o.count : (g.isInstancedBufferGeometry ? g.instanceCount : 1);
        const k = (o.name || o.parent && o.parent.name || '') + ':' + (o.material.customProgramCacheKey ? o.material.customProgramCacheKey() : o.material.type).slice(0, 14) + (o.castShadow ? '*' : '');
        out[k] = (out[k] || 0) + Math.round(t * n);
      });
      return out;
    },
  };
  window.GAME.ready = true;
  if (!TEST) requestAnimationFrame(frame);
}

boot();
