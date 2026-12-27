// Boot, the fixed step loop, screen shapes, and the hooks the test rig uses.

import { View } from './render/view.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Game } from './game.js';
import { FIGHTERS } from './data.js';
import { clamp } from './util.js';

const TEST = new URLSearchParams(location.search).get('test') === '1';
const glCanvas = document.getElementById('gl');
const hudCanvas = document.getElementById('hud');
const safeEl = document.getElementById('safe');

const view = new View(glCanvas);
const hud = new Hud(hudCanvas);
const audio = new Audio();
let game = null;

function handle(act) {
  if (!act) return false;
  if (act === 'start') { audio.ui('start'); askFullscreen(); game.start(); return true; }
  if (act.startsWith('pick:')) { game.select(act.slice(5)); return true; }
  if (act === 'mute') { audio.setMuted(!audio.muted); return true; }
  if (act === 'again') { audio.ui('start'); game.start(); return true; }
  if (act === 'title') { audio.ui('select'); game.toTitle(); return true; }
  return false;
}

function askFullscreen() {
  if (!view.phone) return;
  try {
    const el = document.documentElement;
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null;
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* refused: play on */ }
}

const input = new Input(hudCanvas, {
  facing: () => (game && game.player ? game.player.f : 1),
  active: () => game && game.phase === 'play' && game.sub === 'match',
  onUi: (x, y, type) => {
    if (type === 'down') audio.unlock();
    if (!game) return true;
    if (game.phase === 'play') {
      if (game.sub === 'ladder') { if (type === 'down') input.q.light++; return true; }
      return false;
    }
    if (type !== 'down') return true;
    if (game.phase === 'over' && game.subT < 30) return true;
    handle(hud.hit(x, y));
    return true;
  },
  onKey: (code) => {
    audio.unlock();
    if (!game) return false;
    if (game.phase === 'title') {
      if (code === 'Enter' || code === 'Space' || code === 'KeyJ') { handle('start'); return true; }
      if (code === 'ArrowLeft' || code === 'KeyA' || code === 'ArrowRight' || code === 'KeyD') {
        const ids = game.titleF.map((f) => f.id);
        const i = ids.indexOf(game.pick) + (code === 'ArrowLeft' || code === 'KeyA' ? -1 : 1);
        game.select(ids[(i + ids.length) % ids.length]);
        return true;
      }
      if (code === 'KeyM') { audio.setMuted(!audio.muted); return true; }
      return true;
    }
    if (game.phase === 'over') {
      if (game.subT < 30) return true;
      if (code === 'Enter' || code === 'Space' || code === 'KeyJ') { handle('again'); return true; }
      if (code === 'Escape' || code === 'Backspace') { handle('title'); return true; }
      return true;
    }
    if (code === 'KeyM') { audio.setMuted(!audio.muted); return true; }
    return false;
  },
});

game = new Game(input, audio);
game.startAt = 0.8;

// ---------------------------------------------------------------- screen shape
function readSafe() {
  const cs = getComputedStyle(safeEl);
  return {
    top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0, right: parseFloat(cs.paddingRight) || 0,
  };
}
function resize() {
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  view.safe = hud.safe = readSafe();
  view.resize(w, h);
  hud.resize(w, h, window.devicePixelRatio || 1);
  if (view.camState) view.camState.init = false;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 60));
resize();

// ---------------------------------------------------------------- one frame
let lastTime = 0;
let lastTick = 0;
function renderFrame(dt) {
  // camera smoothing follows simulation ticks, so stepping without drawing still settles the view
  const ticks = Math.max(0, Math.min(600, (game.ticks - lastTick) || 0));
  lastTick = game.ticks;
  const sm = (k) => 1 - Math.pow(1 - k, Math.max(1, ticks));
  const fx = game.fx;
  let fighters = [], match = null, redSide = 0;
  let cam;
  const t = game.clock;
  if (game.phase === 'title') {
    view.setStage(3);
    fighters = game.titleF;
    redSide = game.titleF.findIndex((f) => f.id === game.pick);
    const L = view.layout();
    cam = view.frameCamera(0, 4.3, { snap: true, smooth: 1, band: true, title: L.portrait });
  } else {
    match = game.match;
    if (match) {
      view.setStage(match.stage);
      fighters = match.f;
      const [a, b] = match.f;
      let cx = (a.body.J.pelvis.x + b.body.J.pelvis.x) / 2;
      let sep = Math.abs(a.body.J.pelvis.x - b.body.J.pelvis.x);
      let zoom = 1;
      if (match.phase === 'finish' || match.phase === 'done') {
        const k = clamp(match.pt / 40, 0, 1);
        zoom = 1 - 0.12 * (match.phase === 'done' ? 1 : k);
        if (match.finish) cx = cx * 0.6 + match.finish.x * 0.4;
      }
      if (match.phase === 'transform') { zoom = 0.94; }
      cam = view.frameCamera(cx, sep, { zoom, smooth: game.sceneSnap ? 1 : sm(0.12), snap: game.sceneSnap });
      game.sceneSnap = false;
    } else {
      view.setStage(Math.min(2, game.fight));
      cam = view.frameCamera(0, 3, { smooth: sm(0.1) });
    }
  }
  view.applyCamera(cam, fx.shake, fx.punch, t);
  const tones = game.phase === 'title' ? game.titleF.map((f) => (f.id === game.pick ? 1 : 0.55)) : null;
  view.draw({ fighters, match, fx, time: t, redSide, tones });
  hud.draw(game, view, input, dt);
  input.age(dt);
}

// title camera uses its own band in the middle of the screen
const baseLayout = view.layout.bind(view);
view.layout = function () {
  const L = baseLayout();
  if (game && game.phase === 'title') {
    if (L.portrait) { L.top = L.h * 0.27; L.bottom = L.h * 0.56; }
    else if (L.h < 520) { L.top = L.h * 0.25; L.bottom = L.h * 0.55; }
    else { L.top = L.h * 0.27; L.bottom = L.h * 0.62; }
  }
  return L;
};

// ---------------------------------------------------------------- loop
let acc = 0;
let slow = 0, fast = 0;
function loop(now) {
  requestAnimationFrame(loop);
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (!(dt > 0)) dt = 1 / 60;
  if (dt > 0.25) dt = 0.25;
  acc += dt;
  let n = 0;
  while (acc >= 1 / 60 - 1e-4 && n < 4) { game.tick(); acc -= 1 / 60; n++; }
  if (n >= 4) acc = 0;
  renderFrame(dt);
  // lower the render scale when frames run slow, raise it again when there is room
  if (dt > 0.021) { slow++; fast = 0; } else if (dt < 0.0175) { fast++; slow = Math.max(0, slow - 1); }
  if (slow > 40) { view.setScale(view.scale * 0.86); slow = 0; }
  if (fast > 240 && view.scale < 1) { view.setScale(view.scale * 1.06); fast = 0; }
}

// ---------------------------------------------------------------- hooks
function snapshot() {
  const m = game.match;
  const s = {
    phase: game.phase, time: Math.round(game.time * 100) / 100, score: game.score, over: game.phase === 'over',
    won: game.result ? game.result.won : null, best: game.best, player: game.pick, fight: game.fight + 1, sub: game.sub,
    bot: game.botOn,
  };
  if (m) {
    const [a, b] = m.f;
    Object.assign(s, {
      opponent: b.id, form: b.form, matchPhase: m.phase, round: m.round + 1, rounds: m.rounds.slice(),
      hp: [Math.round(a.hp), Math.round(b.hp)], states: [a.state, b.state], timer: Math.ceil(m.timer / 60),
      stats: m.stats, insight: game.cpu ? Math.round(game.cpu.insight * 100) / 100 : 0,
      reads: Object.keys(game.habits ? game.habits.read : {}),
    });
  }
  if (game.totals) s.totals = game.totals;
  return s;
}

window.GAME = {
  ready: false,
  startAt: 0.8,
  start() { game.start(); },
  step(seconds) {
    const n = Math.max(1, Math.round(seconds * 60));
    const q = audio.quiet;
    audio.quiet = n > 3 || q;
    for (let i = 0; i < n; i++) game.tick();
    audio.quiet = q;
  },
  render() { renderFrame(1 / 60); },
  bot(on) { game.botOn = !!on; if (!on) input.setVirtual(null); },
  state() { return snapshot(); },
  stats() { return { calls: view.calls, triangles: view.tris }; },
  scene(name) {
    if (typeof name === 'string' && name.startsWith('pose:')) { poseScene(name); return; }
    game.stage(name);
    game.sceneSnap = true;
  },
  fighters: Object.keys(FIGHTERS),
};

// Developer view: pose:<fighter>:<move>:<frame>[:<fighter2>] shows a move frozen at a frame.
function poseScene(name) {
  const [, id = 'reed', mv = 'h', fr = '16', id2] = name.split(':');
  game.pick = ['reed', 'wren', 'mire'].includes(id) ? id : 'reed';
  game.start();
  game.fight = 0;
  game.ladder[0] = id2 || 'hollow';
  game.beginFight();
  const m = game.match;
  m.phase = 'fight';
  const [a, b] = m.f;
  if (id === 'hollow') { a.setDef('hollow'); }
  a.x = -1.0; b.x = 1.4;
  a.resetRound(-1.0, 1); b.resetRound(1.4, -1);
  m.phase = 'fight';
  if (mv !== 'idle' && a.def.moves[mv]) a.startMove(m, mv);
  const n = parseInt(fr, 10) || 0;
  const idle = { mx: 0, guard: false, light: false, heavy: false, special: false, throw: false, dash: 0 };
  for (let i = 0; i < n; i++) {
    a.readInput(m, idle); b.readInput(m, idle);
    a.tick(m, b); b.tick(m, a);
    m.updateBodies(false);
  }
  game.sceneSnap = true;
}

// ---------------------------------------------------------------- boot
view.warm();
view.setStage(3);
renderFrame(0);
window.GAME.ready = true;
if (!TEST) {
  lastTime = performance.now();
  requestAnimationFrame(loop);
}
