// Boot, the fixed 1/60 s simulation, the draw loop and the hooks the test rig uses.
import * as THREE from 'three';
import { G, TICK, rng, noises } from './state.js';
import { buildWorld, roomIndex, doors } from './world.js';
import { input, initInput, readKeyboard, consumeTick, releaseLock } from './input.js';
import { P, updatePlayer, syncCamera, enterHide } from './player.js';
import { H, updateHunter, hunterPlace, hunterGoTo } from './hunter.js';
import { updateDoors, doorById, setDoor } from './doors.js';
import { buildTargets, updateInteract } from './interact.js';
import { newGame, updateDirector, endGame, flash } from './director.js';
import { initGfx, resize, render as gfxRender, stats as gfxStats, adaptScale, gfx } from './gfx.js';
import { initHud, updateHud, resizeHud, showTitle } from './hud.js';
import { botTick, setBot, B } from './bot.js';
import { HIDES } from './layout.js';
import * as sfx from './audio.js';
import { animateHunter } from './creature.js';
import { eyeTick } from './post.js';

const params = new URLSearchParams(location.search);
G.test = params.get('test') === '1';

let lastFrame = 0, acc = 0;

function tick() {
  if (G.phase === 'play' && G.ticks % 60 === 0 && window.__trace) {
    window.__trace.push([Math.round(G.time), P.x.toFixed(1), P.z.toFixed(1), P.hidden ? 'HID' : P.mode, H.state, H.x.toFixed(1), H.z.toFixed(1), H.dist.toFixed(1), B.goal ? B.goal.id : '', G.heardPlayer || 0, (B.blockedT || 0).toFixed(1), B.path.length, B.pi, (input.moveY||0).toFixed(1)].join(' '));
    if (window.__trace.length > 900) window.__trace.shift();
  }
  readKeyboard();
  botTick(TICK);
  if (G.phase === 'play' || G.phase === 'title') { G.time += TICK; G.ticks++; }
  if (G.phase === 'title') titleCamera();
  if (G.phase === 'over') { G.overClock = (G.overClock || 0) + TICK; if (input.pressed.has('restart') && G.overClock > 1) restart(); }
  updatePlayer(TICK);
  updateInteract();
  updateDoors(TICK);
  updateHunter(TICK);
  updateDirector(TICK);
  animateHunter(TICK);
  eyeTick(TICK);
  sfx.update(TICK);
  consumeTick();
}

function titleCamera() {
  const t = G.time;
  P.camX = 25 + Math.sin(t * 0.05) * 1.5; P.camY = 1.7; P.camZ = 3.5;
  P.camYaw = Math.PI + Math.sin(t * 0.07) * 0.35; P.camPitch = 0.08 + Math.sin(t * 0.05) * 0.04; P.roll = 0;
  P.x = P.camX; P.z = P.camZ; P.yaw = P.camYaw; P.pitch = P.camPitch;
  P.light = false;
}

function step(seconds) {
  const n = Math.max(1, Math.round(seconds / TICK));
  for (let i = 0; i < n; i++) tick();
}

function render() {
  gfxRender();
  updateHud();
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000 || 0);
  lastFrame = now;
  acc += dt;
  let n = 0;
  while (acc >= TICK && n < 6) { tick(); acc -= TICK; n++; }
  if (n >= 6) acc = 0;
  const t0 = performance.now();
  render();
  adaptScale(dt * 1000);
}

function start() {
  if (G.phase === 'play') return;
  sfx.init();
  showTitle(false);
  newGame();
  G.runs++;
}

function restart() {
  setBot(B.on);
  newGame();
  G.runs++;
}

// ---------------------------------------------------------------- staged moments for the rig
function scene(name) {
  sfx.init();
  showTitle(false); setBot(false); newGame();
  const place = (x, z, lookDeg, pitch) => { P.x = x; P.z = z; P.yaw = lookDeg * Math.PI / 180; P.pitch = pitch || 0; P.room = -1; syncCamera(1); };
  const open = (...ids) => ids.forEach(id => { const d = doorById(id); if (d) { d.locked = false; d.open = d.target = 1; } });
  G.time = 40;
  if (name === 'hero') {
    // the ballroom: moonlight through the tall windows, and something standing in it
    open('d_ball', 'd_ball_din');
    place(28.4, 24.6, 180, 0.1);
    hunterPlace(27.6, 30.6, Math.atan2(-(28.4 - 27.6), -(24.6 - 30.6)));
    P.battery = 1; P.light = true;
    step(0.5);
    flash(0.8, 3); step(0.1);
  } else if (name === 'action') {
    // hidden behind the ballroom curtain while it searches a few steps away
    open('d_ball', 'd_ball_din');
    const h = HIDES.find(x => x.id === 'h_ball');
    place(h.at[0], h.at[1] - 0.6, 0, 0);
    enterHide(h); step(1.2);
    hunterPlace(31.7, 29.5, Math.atan2(-(31 - 31.7), -(32.6 - 29.5)) + 0.6);
    H.state = 'search'; H.st = 0; H.dur = 30; H.heardX = 30.5; H.heardZ = 30; H.headTarget = H.yaw + 0.4; H.wanderT = 99;
    P.holding = true; P.fear = 0.8; P.air = 0.55;
    step(0.6);
    flash(0.6, 1.5); step(0.1);
  } else if (name === 'peak') {
    // the moment it reaches you
    open('d_s6', 'd_s7');
    place(9.0, 15.75, -90, 0.12);
    P.battery = 1; P.light = true;
    hunterPlace(11.6, 15.6, Math.PI / 2);
    H.state = 'found'; H.st = 0; H.headTarget = H.yaw; P.fear = 0.95;
    step(0.7);
  } else if (name === 'title') {
    G.phase = 'title'; showTitle(true);
  } else if (name === 'end') {
    G.clocksSeen = [true, true, true, true]; G.time = 214; G.heardPlayer = 3;
    endGame('storm'); G.overClock = 4;
  }
}

function state() {
  return {
    phase: G.phase, time: +G.time.toFixed(2), score: G.score, over: G.phase === 'over', ending: G.ending,
    heard: G.heardCount || 0, heardYou: G.heardPlayer || 0, hides: G.hides, hunt: H.state, hd: +H.dist.toFixed(1),
    keys: G.keys.size, clocks: G.clocksSeen.filter(Boolean).length, power: G.power, batt: +P.battery.toFixed(2),
    noise: Math.round(G.noiseTotal), sens: +G.sensitivity.toFixed(2), safe: G.safeEmpty || false,
    shutter: +G.shutter.toFixed(2), chain: G.chainOff, waltz: G.radiogramOn,
    player: { x: +P.x.toFixed(2), z: +P.z.toFixed(2), room: P.room, hidden: !!P.hidden, fear: +P.fear.toFixed(2) },
    hunter: { x: +H.x.toFixed(2), z: +H.z.toFixed(2) }, objective: G.objective,
    bot: B.on ? (B.goal ? B.goal.id : '') : null,
  };
}

// ---------------------------------------------------------------- boot
function boot() {
  const canvas = document.getElementById('c');
  const touch = document.getElementById('touch');
  buildWorld();
  buildTargets();
  for (const h of HIDES) h.roomIndex = roomIndex[h.room];
  initGfx(canvas);
  initHud(start, restart);
  initInput(canvas, touch, () => sfx.init());
  resize(); resizeHud();
  window.addEventListener('resize', () => { resize(); resizeHud(); });
  window.addEventListener('orientationchange', () => setTimeout(() => { resize(); resizeHud(); }, 100));
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => { if (document.hidden) sfx.suspend(); else sfx.resume(); });

  // compile every shader before play: one warm frame with everything visible
  G.phase = 'title';
  titleCamera();
  for (const g of gfx.rooms) g.visible = true;
  try { gfx.renderer.compile(gfx.scene, gfx.camera); } catch (e) { /* fine */ }
  gfxRender();
  showTitle(true);

  window.GAME = {
    ready: true,
    startAt: 0.62,
    start() { start(); },
    step(s) { step(s); },
    render() { render(); },
    bot(on) { if (on && G.phase === 'title') start(); setBot(on); },
    state,
    stats() { return gfxStats(); },
    scene(name) { scene(name); },
  };
  window.__dbg = { G, P, H, B, input, gfx, newGame, setBot, sfx, endGame };
  window.__pick = (x, y) => {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(x, y), gfx.camera);
    return rc.intersectObjects(gfx.scene.children, true).slice(0, 3).map(h => [h.object.name || h.object.type, h.object.geometry && h.object.geometry.attributes.position.count, h.point.x.toFixed(2), h.point.y.toFixed(2), h.point.z.toFixed(2)].join(':')).join(' | ');
  };
  window.__trace = [];
  window.__hunter = (x, z, yawDeg, state) => { hunterPlace(x, z, yawDeg * Math.PI / 180); if (state) H.state = state; return 'ok'; };
  window.__runs = (n, secs, early) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      window.__trace = [];
      G.phase = 'title'; start(); setBot(true); if (window.__forceEnding) B.ending = window.__forceEnding;
      let t = 0;
      while (G.phase === 'play' && t < secs) { window.GAME.step(1); t += 1; }
      const line = (G.ending || 'none') + '@' + Math.round(G.time) + '/' + B.ending;
      out.push((G.ending === 'caught' && G.time < early) || !G.ending ? line + ' :: ' + window.__trace.slice(-25, -1).map(l => l.split(' ').slice(0, 10).join(',')).join(' | ') : line);
      setBot(false);
    }
    return out.join('\n');
  };
  window.__hide = (id) => { const h = HIDES.find(x => x.id === id); P.x = h.at[0]; P.z = h.at[1]; enterHide(h); return 'ok'; };
  window.__look = (x, z, yawDeg, pitch, bright) => {
    if (G.phase !== 'play') { showTitle(false); newGame(); }
    P.x = x; P.z = z; P.yaw = yawDeg * Math.PI / 180; P.pitch = pitch || 0; syncCamera(1); P.light = true; P.battery = 1;
    if (!gfx.dbgLight) { gfx.dbgLight = new THREE.PointLight(0xfff0e0, 0, 40, 1.2); gfx.scene.add(gfx.dbgLight); }
    gfx.dbgLight.intensity = bright || 0; gfx.dbgLight.position.set(x, 2.2, z); G.power = false;
    for (const d of doors) { if (d.id !== 'front') d.open = d.target = 1; }
    updateDirector(TICK); render(); return 'ok';
  };
  window.__info = () => JSON.stringify({ goal: B.goal && B.goal.id, path: B.path.slice(B.pi, B.pi + 4), pi: B.pi, yaw: +P.yaw.toFixed(2), pitch: +P.pitch.toFixed(2),
    pos: [+P.x.toFixed(2), +P.z.toFixed(2)], mv: [input.moveX, input.moveY], hunter: [H.state, +H.x.toFixed(1), +H.z.toFixed(1)], ui: G.ui, msg: G.messages.map(m => m.text) });
  if (!G.test) requestAnimationFrame((t) => { lastFrame = t; requestAnimationFrame(frame); });
  else render();
}

boot();
