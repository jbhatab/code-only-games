// Boot: build the simulation, the view, the sound and the controls; expose window.GAME for the test rig.

import { Input, bindDesktop } from './input.js';
import { Game } from './sim/game.js';
import { View } from './gfx/view.js';
import { Hud } from './ui/hud.js';
import { Touch } from './ui/touch.js';
import { Audio } from './audio/audio.js';
import { buildLogo } from './ui/logo.js';
import { stageScene, SCENE_SEED } from './scenes.js';

const TEST = /[?&]test=1/.test(location.search);
const DT = 1 / 60;
const canvas = document.getElementById('view');
const loadbar = document.querySelector('#loadbar i');
const setLoad = (f) => { if (loadbar) loadbar.style.width = Math.round(f * 100) + '%'; };

const isTouch = (('ontouchstart' in window) || navigator.maxTouchPoints > 0) && matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', isTouch);

const input = new Input();
const game = new Game(input);
let view = null, hud = null, touch = null, audio = null;
let lockWanted = !isTouch;
let paused = false;

const G = {
  ready: false,
  startAt: 0.72,
  start() { if (hud) hud.clean = false; beginRun(); },
  step(seconds) {
    const n = Math.max(0, Math.round(seconds / DT));
    for (let i = 0; i < n; i++) {
      if (reel) reelTick();
      game.tick(DT);
    }
  },
  // a cut between staged moments for films: each is played by the bot for its seconds, then the next is staged
  reel(list) { reel = list.map(([name, secs, pan]) => ({ name, secs, pan })); reelI = -1; reelT = 0; reelTick(); },
  render() { if (view) { view.render(); hud.update(); if (touch) touch.update(); } },
  bot(on) { game.bot.setOn(!!on); if (touch) touch.setBot(!!on); },
  state() { const s = game.stateJSON(); if (view) { s.renderScale = +view.scale.toFixed(2); } return s; },
  stats() { return view ? { calls: view.stats.calls, triangles: view.stats.triangles } : { calls: 0, triangles: 0 }; },
  scene(name) { stageScene(name, game, view, hud); if (touch) touch.syncPhase(); },
  sceneSeed: SCENE_SEED,
  game,
};
window.GAME = G;

let reel = null, reelI = -1, reelT = 0;
function reelTick() {
  reelT -= DT;
  if (reelT > 0) { pan(); return; }
  reelI++;
  if (reelI >= reel.length) { reel = null; return; }
  const seg = reel[reelI];
  G.scene(seg.name); G.bot(!seg.pan);
  // (a film is the game being played: it keeps the HUD)
  if (hud) hud.clean = false;
  reelT = seg.secs;
  if (seg.pan) { seg.yaw = game.player.yaw; seg.pitch = game.player.pitch; game.enemies.frozen = false; pan(); }
}
// a camera move for a film cut: the view turns from the staged aim by [yaw, pitch] at the start to [yaw, pitch] at
// the end, eased, while the machines play on
function pan() {
  const seg = reel && reel[reelI];
  if (!seg || !seg.pan) return;
  const [y0, p0, y1, p1] = seg.pan, u = Math.min(1, Math.max(0, 1 - reelT / seg.secs)), e = u * u * (3 - 2 * u);
  game.player.yaw = seg.yaw + y0 + (y1 - y0) * e; game.player.pitch = seg.pitch + p0 + (p1 - p0) * e;
  // (the camera is not playing: it does not overheat while it looks)
  game.player.temp = Math.min(game.player.temp, 25);
}

function beginRun() {
  if (game.phase === 'play') return;
  game.startRun();
  hud.onStart();
  if (touch) touch.syncPhase();
}

function onUserStart(e) {
  // every permission is asked inside the gesture and allowed to fail
  if (audio) audio.unlock();
  if (!isTouch && lockWanted) {
    try { const p = canvas.requestPointerLock && canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* refused */ }
  }
  if (isTouch) {
    try { const el = document.documentElement; const r = el.requestFullscreen && el.requestFullscreen({ navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (err) { /* refused */ }
  }
  beginRun();
}

async function boot() {
  setLoad(0.1);
  view = new View(game, canvas, { touch: isTouch, test: TEST });
  setLoad(0.3);
  await view.build((f) => setLoad(0.3 + f * 0.6));
  G.view = view;
  hud = new Hud(game, view, { touch: isTouch });
  audio = new Audio(game);
  game.listeners.push(audio);
  bindDesktop(input, canvas, {
    sensitivity: 1,
    isPlaying: () => game.phase === 'play' && !paused,
    wantLock: () => lockWanted,
  });
  if (isTouch) touch = new Touch(game, input, hud, view);
  document.getElementById('logo').appendChild(buildLogo());
  hud.showTitle();

  const startBtn = document.getElementById('startBtn');
  startBtn.addEventListener('click', onUserStart);
  document.getElementById('title').addEventListener('click', (e) => { if (e.target === startBtn) return; onUserStart(e); });
  document.getElementById('againBtn').addEventListener('click', (e) => { e.stopPropagation(); onUserStart(e); });
  document.getElementById('over').addEventListener('click', () => { if (game.overT > 1.2) onUserStart(); });
  document.addEventListener('pointerlockchange', () => {
    if (TEST || isTouch) return;
    const locked = document.pointerLockElement === canvas;
    if (!locked && game.phase === 'play' && lockWanted && G._hadLock) { paused = true; document.getElementById('paused').classList.remove('hidden'); }
    if (locked) { G._hadLock = true; paused = false; document.getElementById('paused').classList.add('hidden'); }
  });
  document.addEventListener('pointerlockerror', () => { lockWanted = false; });
  document.getElementById('paused').addEventListener('click', () => {
    paused = false; document.getElementById('paused').classList.add('hidden');
    try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { lockWanted = false; }); } catch (err) { lockWanted = false; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) input.fire = false; });

  setLoad(1);
  await view.warmup();
  document.getElementById('loading').classList.add('hidden');
  G.ready = true;
  if (!TEST) loop();
  else { view.render(); hud.update(); }
}

let last = 0, acc = 0;
function loop() {
  requestAnimationFrame(frame);
}
function frame(now) {
  requestAnimationFrame(frame);
  const t = now / 1000;
  let dt = last ? t - last : DT;
  last = t;
  if (dt > 0.1) dt = 0.1;
  if (!paused) {
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 6) { game.tick(DT); acc -= DT; n++; }
    if (n === 6) acc = 0;
  }
  view.frameTime(dt);
  view.render(acc / DT);
  hud.update();
  if (touch) touch.update();
}

window.addEventListener('resize', () => { if (view) view.resize(); if (hud) hud.resize(); });
window.addEventListener('orientationchange', () => setTimeout(() => { if (view) view.resize(); if (hud) hud.resize(); }, 50));

boot().catch((err) => {
  console.error(err);
  const t = document.getElementById('loadtxt'); if (t) t.textContent = 'FAILED TO START';
});
