// Boot, the fixed 1/60 s simulation, the draw loop and the hooks the test rig uses.
import * as THREE from 'three';
import { G, TICK, rng, noises } from './state.js';
import { buildWorld, roomIndex, doors } from './world.js';
import { input, initInput, readKeyboard, consumeTick, releaseLock } from './input.js';
import { P, updatePlayer, syncCamera, enterHide } from './player.js';
import { H, updateHunter, hunterPlace, hunterGoTo, hunterScript } from './hunter.js';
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
  reelTick(TICK);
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

// The showreel (GAME.scene('reel')): real scenes one after another, each with a slow step forward or turn of the
// head through the normal input, for the film. Times are seconds from the start of the reel.
const REEL = [
  [0, 'hero', { turn: 0.04 }],
  [3.4, 'beauty2', { walk: 0.45, turn: 0.03 }],
  [6.8, 'beauty3', {}],
  [9.4, 'beauty4', { walk: 0.4, turn: -0.03 }],
  [12.8, 'action', {}],
  [16.2, 'beauty6', {}],
  [18.0, 'beauty5', {}],
  [19.6, 'beauty8', {}],
  [21.0, 'approach', {}],
];
let reel = null;
function reelTick(dt) {
  if (!reel || reel.busy) return;
  reel.t += dt;
  const nx = REEL[reel.i + 1];
  if (nx && reel.t >= nx[0]) { reel.i++; reel.busy = true; scene(nx[1]); reel.busy = false; }
  const m = REEL[reel.i][2];
  if (m.walk && G.phase === 'play') { input.moveY = m.walk; input.creep = true; }
  if (m.turn) input.lookDX += m.turn * dt;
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
  if (name === 'reel') { reel = { t: 0, i: 0, busy: true }; scene(REEL[0][1]); reel.busy = false; return; }
  if (!reel || !reel.busy) reel = null;
  sfx.init();
  showTitle(false); setBot(false); newGame(4242);
  // store frames are clean: no objective line, icons or reticle
  document.body.classList.toggle('clean', name.startsWith('beauty') || !!reel);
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
    place(9.0, 15.75, -90, -0.02);
    P.battery = 1; P.light = true;
    hunterPlace(11.6, 15.6, Math.PI / 2);
    H.state = 'found'; H.st = 0; H.headTarget = H.yaw; P.fear = 0.95;
    step(0.7);
  } else if (name === 'beauty1') {
    // the ballroom from the far corner: it crosses the moonlight between the tall windows as the lightning comes
    open('d_ball', 'd_ball_din');
    place(36.8, 19.0, 145, 0.04);
    P.battery = 1; P.light = true;
    hunterPlace(26.6, 27.8, -Math.PI / 2);
    hunterScript([[32.0, 25.5]], 0.8);
    step(1.9);
    flash(0.9, 3); step(0.17);
  } else if (name === 'beauty2') {
    // the lobby from the end of the front desk: rain on the tall windows, the chained doors, it waits by the doors
    place(20.4, 11.4, -38, 0.1);
    P.battery = 1; P.light = true;
    hunterPlace(25.0, 5.4, Math.atan2(-(20.4 - 25.0), -(11.4 - 5.4)));
    step(0.6);
    flash(0.7, 3); step(0.1);
  } else if (name === 'beauty3') {
    // the long gallery: the torch reaches down the runner, and something stands at the end of it
    // later in the night: the emergency bulbs are back on, one of them burning just behind it
    open('d_s6', 'd_s7', 'd_ball');
    G.power = true; G.powerT = G.time - 4;
    // close enough to see it: the dining room's moonlight through its open doors lays across the wall opposite,
    // the satin figure of the damask glints in the bulb's light, and the far window shows at the end
    place(47.0, 15.2, 71.6, 0.05);
    P.battery = 1; P.light = true;
    hunterPlace(42.0, 15.85, -Math.PI / 2);
    H.state = 'found'; H.st = 0; H.headTarget = H.yaw; P.fear = 0.6;
    step(0.6);
  } else if (name === 'beauty4') {
    // the dining room: laid tables gone grey with dust, the rain on the bay, and it is walking between the tables
    open('d_dining', 'd_ball_din');
    place(39.4, 18.6, -140, 0.0);
    P.battery = 1; P.light = true;
    hunterPlace(47.5, 26.5, 0);
    hunterScript([[44.0, 23.5]], 0.7);
    step(2.4);
    flash(0.6, 3); step(0.1);
  } else if (name === 'beauty5') {
    // suite 7's bathroom mirror: you look, and it is standing behind you
    open('d_s7', 'd_s7b');
    hunterPlace(5, 5, 0);
    // the torch off: only the candle on the basin, its flame against the tiles so its light rakes along them
    place(18.0, 28.95, -59.4, 0.04);
    P.battery = 1; P.light = false;
    step(1.05); step(0.3);
  } else if (name === 'beauty7') {
    // the closest you will see it and live: it has come out of the dining room's moonlight and stands over you,
    // the face come down to yours and the hands opening round you; the torch has dropped a little to one side, so
    // half of it is in the beam and half in the dark
    open('d_dining');
    const hx = 44.85, hz = 16.2, cx = 44.1, cz = 15.0;
    place(cx, cz, Math.atan2(-(hx - cx), -(hz - cz)) * 180 / Math.PI, 0.1);
    P.battery = 1; P.light = true;
    hunterPlace(hx, hz, Math.atan2(-(cx - hx), -(cz - hz)));
    H.state = 'caught'; H.st = 0; H.headTarget = H.yaw; P.fear = 0.3;
    step(0.75);
    H.x = hx; H.z = hz;
    P.yaw = Math.atan2(-(hx - P.x), -(hz - P.z)) + 0.12; P.pitch = 0.0;
    step(0.02);
    P.fear = 0.3; P.aimYaw = P.yaw + 0.34; P.aimPitch = P.pitch;
  } else if (name === 'beauty8') {
    // it fills the doorway: the ballroom's doors open on the gallery and it stands in them, the moonlit ballroom
    // behind it, stooping under the lintel
    open('d_ball', 'd_ball_din');
    const hx = 29.0, hz = 17.35, cx = 29.3, cz = 15.3;
    place(cx, cz, Math.atan2(-(hx - cx), -(hz - cz)) * 180 / Math.PI, 0.12);
    P.battery = 1; P.light = true;
    hunterPlace(hx, hz, Math.atan2(-(cx - hx), -(cz - hz)));
    H.state = 'still'; H.st = 0; H.headTarget = H.yaw;
    step(0.6);
    // the lightning behind it, through the ballroom windows, cuts it out of the dark
    flash(0.7, 3); step(0.12);
    P.aimYaw = P.yaw; P.aimPitch = P.pitch - 0.1;
  } else if (name === 'approach') {
    // the end of the film: it comes down the gallery at you through the torch beam and does not stop
    open('d_dining');
    place(47.6, 15.55, 90, 0.06);
    P.battery = 1; P.light = true;
    hunterPlace(42.4, 15.7, -Math.PI / 2);
    hunterScript([[46.5, 15.6]], 0.75);
    // its hands come up into the beam as it closes
    H.reachNear = 3.4;
    P.fear = 0.6;
    step(0.3);
  } else if (name === 'beauty6') {
    // the lounge windows: the lightning shows a tall shape standing behind the curtains
    open('d_lounge');
    hunterPlace(5, 5, 0);
    place(39.6, 7.2, -4, 0.14);
    P.battery = 1; P.light = true;
    // taken as the flash dies away: the room back at night exposure, the shapes still edged with its cold light
    step(0.5); step(0.06); step(0.2);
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
  window.__dbg = { G, P, H, B, input, gfx, newGame, setBot, sfx, endGame, flash };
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
