// Boot, the fixed tick loop, drawing, quality scaling and the hooks the test rig uses.
import * as THREE from 'three';
import { DT, RIM, ATHLETES, LADDER, WIN_SCORE } from './config.js';
import { UNI, setPalette, PAL } from './palette.js';
import { OUTLINE } from './shaders.js';
import { World } from './world.js';
import { Game } from './game.js';
import { AthleteView, BallView } from './actors.js';
import { Director } from './camera.js';
import { Controls } from './input.js';
import { Fx } from './fx.js';
import { Hud } from './hud.js';
import { Audio } from './audio.js';
import { stage } from './scenes.js';
import { safeStore, clamp } from './util.js';

THREE.ColorManagement.enabled = false;

const params = new URLSearchParams(location.search);
const TEST = params.get('test') === '1';
const store = safeStore();
const phone = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || Math.min(screen.width, screen.height) < 600;

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !phone, powerPreference: 'high-performance', stencil: false });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.info.autoReset = false;
renderer.setClearColor(0x1b1530, 1);
renderer.autoClear = false;
const maxDpr = phone ? 1.5 : 2;
let renderScale = 1;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 900);
const world = new World(scene, { phone });
const game = new Game();
const views = [new AthleteView(scene, game.athletes[0]), new AthleteView(scene, game.athletes[1])];
const ballView = new BallView(scene);
const director = new Director(camera);
const controls = new Controls(canvas);
const audio = new Audio();
const fx = new Fx(scene, camera, renderer, game, director, audio);
const hud = new Hud(document.getElementById('hud'), game, controls, store, audio);

// --- shadow map from the sun
const SHADOW = phone ? 1024 : 2048;
const shadowRT = new THREE.WebGLRenderTarget(SHADOW, SHADOW, { depthBuffer: true });
shadowRT.depthTexture = new THREE.DepthTexture(SHADOW, SHADOW);
shadowRT.depthTexture.type = THREE.UnsignedIntType;
const sunCam = new THREE.OrthographicCamera(-11, 11, 11, -11, 1, 60);
sunCam.layers.set(1);
const depthMat = new THREE.MeshDepthMaterial();
UNI.uShadowMap.value = shadowRT.depthTexture;
const biasM = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

function updateSun() {
  const L = UNI.uLightDir.value;
  const c = new THREE.Vector3(0, 0, 4);
  sunCam.position.copy(c).addScaledVector(L, 30);
  sunCam.lookAt(c);
  sunCam.updateMatrixWorld();
  sunCam.updateProjectionMatrix();
  UNI.uShadowMat.value.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse).premultiply(biasM);
}

// --- events into the presentation layer
game.on((type, d) => {
  fx.onEvent(type, d);
  hud.onEvent(type, d);
  audio.onEvent(type, d, game);
  if (type === 'roster') views[1].build(game.athletes[1]);
  if (type === 'replay') director.setMode('replay');
  if (type === 'replayEnd') director.setMode('game');
  if (type === 'over') { director.setMode('end'); view.endAth = d.win ? game.player : game.opp; }
});
const view = { heroPos: new THREE.Vector3(), heroLook: new THREE.Vector3(), heroFov: 50, replayAthPos: new THREE.Vector3(), endAth: null };

// --- sizing
let W = 1, H = 1;
function resize() {
  W = Math.max(1, window.innerWidth); H = Math.max(1, window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr) * renderScale;
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  director.aspect = W / H;
  UNI.uRes.value.set(W * dpr, H * dpr);
  // halftone cells scale with the screen so they read as print, not noise
  UNI.uDot.value = Math.max(3.2, Math.min(W, H) * dpr / 150);
  hud.resize(W, H);
  fx.resize(W, H, dpr);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 60));
resize();

// --- flow helpers
function startGame(opp) {
  game.newGame(opp || hud.selectedOpp(), false);
  director.setMode('game');
  director.cut = true;
  hud.show('play');
  audio.startMusic();
}
hud.onStart = startGame;
hud.onTitle = () => { toTitle(); };
controls.onFirstGesture = () => audio.unlock();
controls.uiHit = (x, y, e) => hud.hit(x, y, e);

function toTitle() {
  game.newGame(hud.selectedOpp(), true);
  game.phase = 'attract';
  director.setMode('title');
  director.cut = true;
  hud.show('title');
}

// --- the tick
let simTime = 0;
let logicMs = 0;
function tick() {
  const me = game.athletes[0];
  if (!game.botOn && !game.attract) controls.apply(me.input, DT, game, me);
  else controls.apply(_dummyInput, DT, game, me);
  const t0 = performance.now();
  game.tick(DT);
  if (!game.botOn && !game.attract) me.input.clearEvents();
  logicMs = logicMs * 0.95 + (performance.now() - t0) * 0.05;
  fx.tick(DT);
  hud.tick(DT);
  audio.tick(DT, game);
  simTime += DT;
  // the camera is simulated with the game so a step without drawing still moves it
  if (game.replay) {
    const k = game.frameAt(game.replay.frameIdx) + (game.athletes[0] === game.replay.a ? 0 : 3 + 21 * 4 + 1);
    view.replayAthPos.set(game.rec[k], game.rec[k + 1], game.rec[k + 2]);
  }
  director.update(DT, game, view);
}
const _dummyInput = { mx: 0, mz: 0, shoot: false, shootDown: false, shootUp: false, cross: 0, stepback: false, burst: false, steal: false, clearEvents() {} };

// --- drawing
let frames = 0;
function render() {
  renderer.info.reset();
  const t = simTime;
  UNI.uTime.value = t;
  setPalette(game.sunset, game.heatLook);
  UNI.uHype.value = fx.hype;
  UNI.uFlash.value = fx.flash;
  UNI.uReplay.value = game.replay ? 1 : 0;
  world.floorMat.uniforms.uClear.value = game.live && game.needClear && game.ball.holder === game.offense ? 1 : 0;
  // poses: live or from the replay tape
  if (game.replay) {
    const r = game.replay;
    const base = game.frameAt(r.frameIdx);
    const R = game.rec;
    let k = base;
    for (let i = 0; i < 2; i++) {
      _root[0] = R[k]; _root[1] = R[k + 1]; _root[2] = R[k + 2];
      views[i].apply(R, _root, k + 3);
      k += 3 + 21 * 4;
      views[i].setGlow(R[k]);
      k += 1;
    }
    _bp.set(R[k], R[k + 1], R[k + 2]); _bq.set(R[k + 3], R[k + 4], R[k + 5], R[k + 6]);
    ballView.set(_bp, _bq);
    k += 7;
    _netTmp.p = R.subarray(k, k + 72 * 3);
    _netTmp.cons = game.ball.net.cons; _netTmp.cordCount = game.ball.net.cordCount;
  } else {
    for (const v of views) v.fromSim();
    ballView.set(game.ball.pos, game.ball.quat);
  }
  world.updateNet(game.replay ? _netTmp : game.ball.net, camera);
  fx.render(1 / 60);
  // outline width in world units per pixel at distance 1
  const dpr = renderer.getPixelRatio();
  OUTLINE.px.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (H);
  OUTLINE.mis.value.set(0.8 / W, -0.8 / H);
  // shadow pass
  updateSun();
  scene.overrideMaterial = depthMat;
  renderer.setRenderTarget(shadowRT);
  renderer.clear();
  renderer.render(scene, sunCam);
  scene.overrideMaterial = null;
  renderer.setRenderTarget(null);
  renderer.clear();
  renderer.render(scene, camera);
  fx.renderOverlay();
  hud.render(camera, W, H);
  frames++;
}
const _root = [0, 0, 0];
const _bp = new THREE.Vector3(), _bq = new THREE.Quaternion();
const _netTmp = { p: null, cons: null, cordCount: 0 };

// --- adaptive resolution
let slowT = 0, fastT = 0, lastFrame = performance.now();
function adapt(now) {
  const ft = now - lastFrame;
  lastFrame = now;
  if (ft > 24) { slowT += ft; fastT = 0; } else if (ft < 15) { fastT += ft; slowT = Math.max(0, slowT - ft); }
  if (slowT > 1200 && renderScale > 0.55) { renderScale = Math.max(0.55, renderScale - 0.12); slowT = 0; resize(); }
  if (fastT > 6000 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.1); fastT = 0; resize(); }
}

// --- warm up: compile every shader before play
function warm() {
  setPalette(0.3, 0);
  updateSun();
  renderer.compile(scene, camera);
  scene.overrideMaterial = depthMat;
  renderer.compile(scene, sunCam);
  scene.overrideMaterial = null;
  fx.warm(renderer);
  render();
}

let acc = 0, last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.25) dt = 0.25;
  acc += dt;
  let n = 0;
  while (acc >= DT && n < 5) { tick(); acc -= DT; n++; }
  if (n === 5) acc = 0;
  adapt(now);
  render();
}

// --- hooks for the test rig
window.GAME = {
  _game: game,
  _dir: director,
  ready: false,
  startAt: 0.72,
  start() { startGame(); },
  step(seconds) {
    const n = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < n; i++) tick();
    render();
    settleCss(seconds);
  },
  render() { render(); },
  bot(on) { game.botOn = !!on; if (on) game.brains[0].hist.forEach(() => 0); },
  state() {
    const a = game.athletes;
    return {
      phase: game.phase === 'title' || game.phase === 'attract' ? 'title' : (game.phase === 'over' ? 'over' : 'play'),
      rawPhase: game.phase,
      time: +simTime.toFixed(2),
      gameTime: +game.stats.gameTime.toFixed(2),
      score: game.score.slice(),
      over: game.phase === 'over',
      win: game.result ? game.result.win : null,
      opponent: a[1].key,
      offense: game.offense.id,
      live: game.live,
      needClear: game.needClear,
      shotClock: +game.shotClock.toFixed(1),
      heat: a.map((x) => +x.heat.toFixed(2)),
      heated: a.map((x) => x.heated > 0),
      sunset: +game.sunset.toFixed(2),
      stats: game.stats,
      players: a.map((x) => ({ key: x.key, state: x.state, x: +x.pos.x.toFixed(2), z: +x.pos.z.toFixed(2), y: +x.y.toFixed(2), ball: x.hasBall, s: x.stats })),
      ball: { state: game.ball.state, x: +game.ball.pos.x.toFixed(2), y: +game.ball.pos.y.toFixed(2), z: +game.ball.pos.z.toFixed(2) },
      logicMs: +logicMs.toFixed(3),
      renderScale,
    };
  },
  stats() { return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }; },
  scene(name) {
    stage(name, { game, director, view, hud, fx, startGame, toTitle, audio });
    director.update(DT, game, view);
    render();
    settleCss(5);
  },
};

// stepped time also moves the page's own CSS animations on, so a stepped picture matches what a player would see
function settleCss(seconds) {
  let list = [];
  try { list = document.getAnimations ? document.getAnimations() : []; } catch (e) { list = []; }
  for (const an of list) {
    try {
      const t = an.effect && an.effect.getComputedTiming ? an.effect.getComputedTiming() : null;
      if (!t || !isFinite(t.endTime)) continue;
      an.currentTime = Math.min(t.endTime, (an.currentTime || 0) + seconds * 1000);
    } catch (e) { /* ignore */ }
  }
}

function boot() {
  toTitle();
  warm();
  // a few ticks so the attract game is already moving
  for (let i = 0; i < 30; i++) tick();
  window.GAME.ready = true;
  hud.ready();
  if (!TEST) requestAnimationFrame(loop);
}
boot();
