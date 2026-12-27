// Boot: renderer, screen size and safe areas, input, the fixed-step loop and the test hooks.

import * as THREE from 'three';
import { Game, TICK } from './sim/game.js';
import { View } from './gfx/view.js';
import { Hud } from './ui/hud.js';
import { Audio } from './audio.js';
import { stageScene } from './scenes.js';

const TEST = /[?&]test=1/.test(location.search);
const game = new Game();
const hud = new Hud(game);
const audio = new Audio();
audio.muted = game.muted;

const canvas = document.createElement('canvas');
canvas.className = 'gl';
document.body.insertBefore(canvas, document.body.firstChild);
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
} catch (e) {
  hud.root.innerHTML = '<div class="title" style="top:40%">This game needs WebGL2</div>';
  throw e;
}
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearColor(0x0b0a0e, 1);
renderer.info.autoReset = false;
renderer.sortObjects = true;

const view = new View(renderer, game, hud, audio);

// ---------------------------------------------------------------- size, pixel ratio, safe areas
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.appendChild(probe);
const coarse = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
let renderScale = 1;
let W = 0, H = 0;

function capDpr() {
  const phone = coarse || Math.min(window.innerWidth, window.innerHeight) < 600;
  return Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2);
}

function resize() {
  const w = Math.max(1, Math.round(window.innerWidth)), h = Math.max(1, Math.round(window.innerHeight));
  const cs = getComputedStyle(probe);
  const safe = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  W = w; H = h;
  const dpr = capDpr() * renderScale;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  game.resize(w, h, safe);
  if (view.ready) view.resize(w, h, dpr);
  else view.dpr = dpr;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- input: everything goes through the game's queue
let lastX = -1, lastY = -1;
function pt(e) { return { x: e.clientX, y: e.clientY }; }
function onDown(e) {
  audio.unlock();
  if (e.cancelable) e.preventDefault();
  const p = pt(e);
  lastX = p.x; lastY = p.y;
  try { canvas.setPointerCapture && e.target === canvas && canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture may be refused */ }
  game.pushInput({ type: 'down', x: p.x, y: p.y, id: e.pointerId, ptype: e.pointerType === 'mouse' ? 'mouse' : 'touch' });
}
function onMove(e) {
  const p = pt(e);
  lastX = p.x; lastY = p.y;
  game.pushInput({ type: 'move', x: p.x, y: p.y, id: e.pointerId, ptype: e.pointerType === 'mouse' ? 'mouse' : 'touch' });
}
function onUp(e) {
  const p = pt(e);
  game.pushInput({ type: 'up', x: p.x, y: p.y, id: e.pointerId, ptype: e.pointerType === 'mouse' ? 'mouse' : 'touch' });
}
function onCancel(e) {
  game.pushInput({ type: 'cancel', x: lastX, y: lastY, id: e.pointerId, ptype: e.pointerType === 'mouse' ? 'mouse' : 'touch' });
}
window.addEventListener('pointerdown', onDown, { passive: false });
window.addEventListener('pointermove', onMove, { passive: true });
window.addEventListener('pointerup', onUp, { passive: true });
window.addEventListener('pointercancel', onCancel, { passive: true });
window.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
window.addEventListener('touchstart', (e) => { if (e.cancelable && e.touches.length > 1) e.preventDefault(); }, { passive: false });
window.addEventListener('gesturestart', (e) => e.preventDefault());
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => { game.pushInput({ type: 'wheel', dy: e.deltaY * (e.deltaMode === 1 ? 30 : 1), x: lastX, y: lastY, id: 0 }); }, { passive: true });
window.addEventListener('keydown', (e) => {
  audio.unlock();
  const k = e.key;
  if ([' ', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(k)) e.preventDefault();
  if (e.repeat) return;
  game.pushInput({ type: 'key', key: k, x: lastX, y: lastY });
});
window.addEventListener('blur', () => game.pushInput({ type: 'cancel', x: lastX, y: lastY, id: game.g.id }));

// ---------------------------------------------------------------- one frame
let lastDrawnTime = 0;
let frameMs = 16;
function drawFrame(dt) {
  renderer.info.reset();
  audio.setIntensity(game.combat ? game.combat.window.length / 5 : 0);
  view.render(dt, game.time, true);
  hud.update(view);
  lastDrawnTime = game.time;
}

// bring the picture up to the game's time (after steps without drawing), then draw once
function catchUpAndDraw() {
  const gap = Math.min(1.2, Math.max(0, game.time - lastDrawnTime));
  let t = game.time - gap;
  while (game.time - t > 1e-6) {
    const d = Math.min(1 / 30, game.time - t);
    t += d;
    if (game.time - t > 1e-6) view.render(d, t, false);
  }
  drawFrame(gap > 0 ? Math.min(1 / 30, gap) : 0);
}

// ---------------------------------------------------------------- loop
let acc = 0;
let prev = 0;
let slow = 0, fast = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (!prev) prev = now;
  let dt = (now - prev) / 1000;
  prev = now;
  if (dt > 0.25) dt = 0.25;
  acc += dt;
  let n = 0;
  while (acc >= TICK && n < 8) { game.tick(TICK); acc -= TICK; n++; }
  if (n === 8) acc = 0;
  audio.update(dt);
  const t0 = performance.now();
  drawFrame(Math.min(dt, 0.05));
  // keep the frame rate: lower the render scale when frames run long, raise it again when there is room
  frameMs = frameMs * 0.95 + dt * 1000 * 0.05;
  void t0;
  if (frameMs > 21) { slow += dt; fast = 0; } else if (frameMs < 15) { fast += dt; slow = 0; } else { slow = 0; fast = 0; }
  if (slow > 1.2 && renderScale > 0.55) { renderScale = Math.max(0.55, renderScale * 0.85); slow = 0; frameMs = 16; resize(); }
  if (fast > 5 && renderScale < 1) { renderScale = Math.min(1, renderScale * 1.12); fast = 0; resize(); }
}

// ---------------------------------------------------------------- boot
async function boot() {
  hud.setLoading(0.02);
  hud.update(view);
  await view.init((f) => { hud.setLoading(f); });
  view.resize(W, H, renderer.getPixelRatio());
  resize();
  // compile every shader before play so the first fight never hitches
  try { renderer.compile(view.scene, view.camera); } catch (e) { /* compiled on first use instead */ }
  hud.setLoading(1);
  GAME.ready = true;
  if (TEST) catchUpAndDraw();
  else requestAnimationFrame(loop);
}

const GAME = {
  ready: false,
  get startAt() { return game.startAt(); },
  start() { if (game.screen === 'title' || game.screen === 'over') game.start(); return true; },
  step(seconds) { game.step(seconds || 0); return game.state(); },
  render() { if (view.ready) catchUpAndDraw(); return true; },
  bot(on) { game.botOn = on === undefined ? true : !!on; return game.botOn; },
  state() { return game.state(); },
  stats() { const r = renderer.info.render; return { calls: r.calls, triangles: r.triangles }; },
  scene(name) { const ok = stageScene(game, name); lastDrawnTime = Math.max(0, game.time - 1.2); return ok; },
};
window.GAME = GAME;
boot().catch((e) => { console.error(e); });
