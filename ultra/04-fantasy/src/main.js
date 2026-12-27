// Boot: renderer, the fixed step loop, automatic render scale, and the hooks the test rig uses.
import * as THREE from 'three';
import { Game } from './game/game.js';

const TEST = new URLSearchParams(location.search).get('test') === '1';
const canvas = document.getElementById('c');
// a phone is a touch screen: a small desktop window (or a headless one) keeps the desktop tier
const phone = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 700);

window.GAME = {
  ready: false,
  startAt: 0.78,
  start() {},
  step() {},
  render() {},
  bot() {},
  state: () => ({ phase: 'title', time: 0, score: 0, over: false }),
  stats: () => ({ calls: 0, triangles: 0 }),
  scene() {},
};

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, alpha: false });
} catch (e) {
  document.body.insertAdjacentHTML('beforeend', '<div class="nogl">This painting needs WebGL2 to move.</div>');
  throw e;
}

const game = new Game(renderer, { TEST, phone });
await game.init();

Object.assign(window.GAME, {
  start: () => game.start(),
  step: (s) => {
    const n = Math.round(Math.max(0, s) * 60);
    for (let i = 0; i < n; i++) game.tick();
  },
  render: () => game.render(),
  bot: (on) => game.setBot(on),
  state: () => game.getState(),
  stats: () => ({ calls: game.stats.calls, triangles: game.stats.triangles }),
  scene: (name) => game.stageScene(String(name)),
});
window.GAME.ready = true;
window.GAME.debug = game;
document.body.classList.add('ready');

if (!TEST) {
  let last = -1;
  let acc = 0;
  let ema = 16, slowT = 0, fastT = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    // the first frame's timestamp can predate a long load: never let the clock run backwards
    if (last < 0) last = now;
    let dt = (now - last) / 1000;
    last = now;
    dt = Math.min(0.1, Math.max(0, dt));
    acc += dt;
    let n = 0;
    while (acc >= 1 / 60 - 1e-6 && n < 5) {
      game.tick();
      acc -= 1 / 60;
      n++;
    }
    if (n === 5) acc = 0;
    game.render();
    // lower the render scale when frames run slow, raise it again when there is room
    ema = ema * 0.94 + dt * 1000 * 0.06;
    if (ema > 20.5) {
      slowT += dt;
      fastT = 0;
      if (slowT > 0.8) { game.setRenderScale(game.renderScale - 0.1); slowT = 0; }
    } else if (ema < 14.5) {
      fastT += dt;
      slowT = 0;
      if (fastT > 4) { game.setRenderScale(game.renderScale + 0.05); fastT = 0; }
    } else { slowT = 0; fastT = 0; }
  };
  requestAnimationFrame(frame);
}
