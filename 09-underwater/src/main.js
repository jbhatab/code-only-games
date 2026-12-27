// Hadal Light: boot, the frame loop, the camera and the test hooks.
import * as THREE from 'three';
import { initGfx, gfx, U, resize, isTest, isPhone, isTouch, adaptResolution } from './gfx.js';
import { buildTerrain, cullTerrain } from './terrain.js';
import { makeDome, makeShafts, makeSnow, makeSparks, updateEnv, envState } from './env.js';
import { buildWorld, W } from './world.js';
import { buildProps, syncNodes, props, cullProps } from './props.js';
import { buildCreatures, drawCreatures } from './creatures.js';
import { eco, bindEco } from './eco.js';
import { buildDiver, poseDiver, scannerTip, lampPoint } from './diver.js';
import { makeGlows, glow, glowBegin, glowEnd, bubbles, silt, bubbleBurst, siltPuff, makeScanBeam, makeLampCone, makeSonar, makeBeam } from './fx.js';
import { G, tick, startPlay, resetGame, emit, hurt, DT, basis } from './game.js';
import { input, attachInput, clearInput } from './input.js';
import { initHud, updateHud, hudEvent, showTitle, showEnd, hideEnd, showHud, setBest, refreshCraft, clearToasts } from './hud.js';
import { audio } from './audio.js';
import { setBot, botTick, botState } from './bot.js';
import { field, LANTERN, VENTS, metres, axisX, axisZ, wallR, Z_SCALE, floorH } from './field.js';
import { TUNE } from './config.js';
import { clamp, store, smoothstep } from './util.js';
import { stageScene } from './scenes.js';

const app = document.getElementById('app');
const GAME = window.GAME = { ready: false, startAt: 0.72 };
let terrain, dome, shafts, snow, sparks, diver, scanBeam, lampCone, sonarShell, beam;
const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), shake: 0, init: false };
let lastFrame = 0, acc = 0, loopOn = false, botWanted = false;

bindEco(emit, hurt);

// ---------------------------------------------------------------------------
async function boot() {
  initGfx(app);
  await new Promise((r) => setTimeout(r, 0));
  buildWorld();
  terrain = buildTerrain(isPhone ? 'low' : 'high');
  gfx.scene.add(terrain.group);
  dome = makeDome(); gfx.scene.add(dome);
  shafts = makeShafts(); gfx.scene.add(shafts);
  snow = makeSnow(); gfx.scene.add(snow);
  sparks = makeSparks(); gfx.scene.add(sparks);
  buildProps(gfx.scene);
  resetGame();
  buildCreatures(gfx.scene);
  diver = buildDiver(); gfx.scene.add(diver);
  gfx.scene.add(makeGlows());
  gfx.scene.add(bubbles.mesh); gfx.scene.add(silt.mesh);
  scanBeam = makeScanBeam(); gfx.scene.add(scanBeam);
  lampCone = makeLampCone(); gfx.scene.add(lampCone);
  sonarShell = makeSonar(); gfx.scene.add(sonarShell);
  const ly = floorH(LANTERN.x, LANTERN.z);
  beam = makeBeam(LANTERN.x, ly + 6, LANTERN.z, -ly - 6); gfx.scene.add(beam);
  initHud();
  attachInput(gfx.canvas, {
    userActive: () => { if (botState.on && !isTest && G.phase === 'play' && !botWanted) setBot(false); },
    wantLock: () => G.phase === 'play' && !isTouch && !G.craftOpen,
    onEnter: (code) => { if (G.phase === 'title' && code === 'Enter') beginFromTitle(); else if (G.phase === 'over' && code === 'Enter') beginFromTitle(); },
  });
  document.getElementById('bDive').addEventListener('click', (e) => { e.preventDefault(); beginFromTitle(); });
  document.getElementById('bAgain').addEventListener('click', (e) => { e.preventDefault(); beginFromTitle(); });
  // let a tap anywhere on the title start too (the rig taps the centre)
  document.getElementById('title').addEventListener('click', (e) => { if (e.target.id !== 'bDive') beginFromTitle(); });
  // sound may only start inside a gesture
  const wake = () => { if (G.phase !== 'title') audio.init(); };
  window.addEventListener('pointerdown', wake, true);
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyM') { audio.setMuted(!audio.muted); store.set('hadal.mute', audio.muted ? 1 : 0); } wake(); }, true);
  if (store.get('hadal.mute', 0)) audio.muted = true;
  window.addEventListener('resize', () => { resize(); });
  window.addEventListener('orientationchange', () => setTimeout(resize, 50));
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  setBest(store.get('hadal.best', 0));
  // warm the title camera, then compile every shader before showing anything
  G.phase = 'title';
  for (let i = 0; i < 30; i++) tick();
  placeTitleCamera(true);
  compileAll();
  document.getElementById('loading').classList.add('hidden');
  showTitle(true);
  GAME.ready = true;
  if (!isTest) { loopOn = true; lastFrame = performance.now(); requestAnimationFrame(frame); }
}

function compileAll() {
  // everything visible once so the GPU programs exist before play
  const hidden = [];
  gfx.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  scanBeam.visible = true; sonarShell.visible = true;
  try { gfx.renderer.compile(gfx.scene, gfx.camera); } catch (e) { /* ignore */ }
  renderFrame(0);
  for (const o of hidden) o.visible = false;
  scanBeam.visible = false; sonarShell.visible = false;
}

function beginFromTitle(force) {
  if (G.phase === 'play' && !G.over && force !== true) return;
  audio.init();
  hideEnd();
  showTitle(false);
  clearInput();
  startPlay();
  showHud(true);
  cam.init = false;
  refreshCraft();
  if (botWanted) setBot(true);
}

// ---------------------------------------------------------------------------
// Camera
const tv = new THREE.Vector3(), tf = { x: 0, y: 0, z: 0 }, tr = { x: 0, y: 0, z: 0 };
function placeTitleCamera(snap) {
  // from above the wreck, out over the lip and down into the trench,
  // where one small light keeps blinking
  const t = G.time;
  const w = W.wreck;
  const sway = Math.sin(t * 0.05) * 3;
  const tall = gfx.camera.aspect < 1;
  // portrait: behind the wreck, looking past it over the lip
  if (tall) tv.set(w.x + 19 + sway * 0.5, w.y + 11 + Math.sin(t * 0.07) * 1.2, w.z + 5);
  else tv.set(w.x + 6 + sway, w.y + 19 + Math.sin(t * 0.07) * 1.2, w.z + 16);
  cam.pos.lerp(tv, snap ? 1 : 0.03);
  if (tall) cam.look.set(w.x - 40, w.y - 26, w.z - 6 + sway * 0.5);
  else cam.look.set(w.x - 70, w.y - 52, w.z - 12 + sway * 0.5);
  gfx.camera.position.copy(cam.pos);
  gfx.camera.lookAt(cam.look);
}
function camDistance() {
  const portrait = gfx.h > gfx.w;
  return portrait ? 7.4 : 6.4;
}
const CAM_LIFTS = [0, 1.6, 3.2, 4.8];
function placePlayCamera(dt) {
  const p = G.p;
  basis(p.yaw, p.pitch, tf, tr);
  const portrait = gfx.h > gfx.w;
  const tx = p.x, ty = p.y + 0.4, tz = p.z;
  const dist = camDistance();
  // behind and above the diver; the rise keeps a flat swimmer from filling the frame
  const rise = (portrait ? 1.7 : 1.35) * (1 - Math.max(0, -tf.y) * 0.5);
  // swimming up, the camera drops under the diver less steeply (rock checks below lift it)
  let ox = tf.x, fy = tf.y > 0.3 ? 0.3 + (tf.y - 0.3) * 0.5 : tf.y, oz = tf.z;
  const ol = Math.hypot(ox, fy, oz) || 1;
  ox /= ol; fy /= ol; oz /= ol;
  // rock behind the diver: first try rising over it, then pull in
  let free = 0, lift = 0;
  for (const extra of CAM_LIFTS) {
    let f = dist;
    for (let s = 0.6; s <= dist; s += 0.35) {
      const k = s / dist;
      const x = tx - ox * s, y = ty - fy * s + (rise + extra) * k, z = tz - oz * s;
      if (field(x, y, z) < 0.55) { f = Math.max(1.4, s - 0.4); break; }
    }
    if (f > free + 0.3) { free = f; lift = extra; }
    if (f >= dist * 0.85) break;
  }
  const kf = free / dist;
  tv.set(tx - ox * free, ty - fy * free + (rise + lift) * kf, tz - oz * free);
  if (!cam.init) { cam.pos.copy(tv); cam.init = true; }
  const k = 1 - Math.exp(-dt * 8);
  cam.pos.lerp(tv, k);
  if (field(cam.pos.x, cam.pos.y, cam.pos.z) < 0.4) cam.pos.copy(tv);
  const la = portrait ? 4 : 7;
  cam.look.set(tx + tf.x * la, ty + tf.y * la + (portrait ? 0.45 : 0.6), tz + tf.z * la);
  gfx.camera.position.copy(cam.pos);
  if (cam.shake > 0) {
    gfx.camera.position.x += (Math.random() - 0.5) * cam.shake * 0.25;
    gfx.camera.position.y += (Math.random() - 0.5) * cam.shake * 0.25;
    cam.shake = Math.max(0, cam.shake - dt * 2.5);
  }
  gfx.camera.lookAt(cam.look);
}
function placeEndingCamera(dt) {
  // close orbit while the Lantern opens, then a long rise up the trench
  // following the column of light until the sun comes back
  const t = G.ending.t;
  const ly = LANTERN.y;
  let x, y, z, lx, lyk, lz;
  const a = 0.5 + t * 0.16;
  if (t < 4) {
    const r = 22 - t * 0.8;
    x = LANTERN.x + Math.cos(a) * r; z = LANTERN.z + Math.sin(a) * r; y = ly + 5 + t * 0.9;
    lx = LANTERN.x; lyk = ly + 6 + t * 0.6; lz = LANTERN.z;
  } else {
    const u = Math.min(1, (t - 4) / 11);
    const e = u * u * (3 - 2 * u) * 0.75 + u * u * 0.25;
    y = ly + 8.6 + e * (-30 - ly - 8.6);
    const rr = Math.max(8, Math.min(22, wallR(y) - 10));
    const ax = axisX(y), az = axisZ(y);
    // swing around the column, staying inside the walls
    const bx = LANTERN.x - ax, bz = (LANTERN.z - az) / Z_SCALE;
    x = ax + bx * 0.5 + Math.cos(a) * rr * 0.8; z = az + (bz * 0.5 + Math.sin(a) * rr * 0.8) * Z_SCALE;
    let guard = 0;
    while (field(x, y, z) < 4 && guard++ < 12) { x += (ax - x) * 0.2; z += (az - z) * 0.2; }
    // look down the column at first, then up toward the light
    const look = smoothstep(0.82, 1.0, u);
    lx = LANTERN.x; lz = LANTERN.z;
    lyk = y - 30 + look * 60;
  }
  // keep the leviathan's body from filling the frame: stand off from it
  const n = eco.levi.nodes;
  for (let k = 0; k < 44; k += 2) {
    const dx = x - n[k * 3], dy = y - n[k * 3 + 1], dz = z - n[k * 3 + 2];
    const d = Math.hypot(dx, dy, dz);
    if (d < 30 && d > 0.01) { const push = (30 - d) / d; x += dx * push * 0.5; z += dz * push * 0.5; }
  }
  for (let g = 0; g < 12 && field(x, y, z) < 4; g++) { x += (axisX(y) - x) * 0.2; z += (axisZ(y) - z) * 0.2; }
  tv.set(x, y, z);
  if (!cam.endInit) { cam.pos.copy(tv); cam.look.set(lx, lyk, lz); cam.endInit = true; }
  cam.pos.lerp(tv, 1 - Math.exp(-dt * 3));
  cam.look.lerp(tv.set(lx, lyk, lz), 1 - Math.exp(-dt * 3));
  gfx.camera.position.copy(cam.pos);
  gfx.camera.lookAt(cam.look);
}

// project a world point to CSS pixels (null if behind), used by the HUD and taps
const pv = new THREE.Vector3();
const projRing = Array.from({ length: 16 }, () => ({ x: 0, y: 0, behind: false }));
let projI = 0;
function project(x, y, z, allowBehind) {
  pv.set(x, y, z).project(gfx.camera);
  const behind = pv.z > 1;
  if (behind && !allowBehind) return null;
  // a small ring of reused results: callers read them right away
  const o = projRing[projI = (projI + 1) % projRing.length];
  o.x = (pv.x * 0.5 + 0.5) * gfx.w; o.y = (-pv.y * 0.5 + 0.5) * gfx.h; o.behind = behind;
  return o;
}
G.project = project;

// ---------------------------------------------------------------------------
// Lights: the lamp follows the view, four point lights go to what matters most.
// a fixed pool of light records, reused every frame
const lightPool = Array.from({ length: 24 }, () => ({ x: 0, y: 0, z: 0, r: 0, c0: 0, c1: 0, c2: 0, pri: 0, score: 0 }));
const lights = [];
let poolN = 0;
function addLight(x, y, z, r, c0, c1, c2, pri) {
  if (poolN >= lightPool.length) return;
  const l = lightPool[poolN++];
  l.x = x; l.y = y; l.z = z; l.r = r; l.c0 = c0; l.c1 = c1; l.c2 = c2; l.pri = pri;
  lights.push(l);
}
const byScore = (a, b) => a.score - b.score;
function assignLights() {
  const cx = gfx.camera.position.x, cy = gfx.camera.position.y, cz = gfx.camera.position.z;
  lights.length = 0; poolN = 0;
  for (const f of G.flares) addLight(f.x, f.y, f.z, 22, 2.2 * (0.85 + Math.random() * 0.3), 0.6, 0.25, 3);
  const lantK = G.ending ? Math.min(2, 1 + G.ending.t * 0.25) : 1;
  const blink = lanternBlink(G.time) * lantK;
  addLight(LANTERN.x, LANTERN.y + 3, LANTERN.z, 130 * lantK, 1.4 * blink, 1.15 * blink, 0.7 * blink, 4);
  const w = W.wreck;
  const wb = (Math.sin(G.time * 3.2) > 0.6) ? 1 : 0.1;
  addLight(w.x, w.y + 4, w.z, 14, 1.4 * wb, 0.2 * wb, 0.15 * wb, 1);
  addLight(w.x - 3.5, w.y + 0.5, w.z, 18, 0.9, 0.85, 0.7, 1);
  for (const v of VENTS) addLight(v.x, (v.topY || v.y) + 1, v.z, 26, 1.6, 0.55, 0.15, 1);
  for (const l of lights) l.score = Math.hypot(l.x - cx, l.y - cy, l.z - cz) - l.r * 0.6 - l.pri * 15;
  lights.sort(byScore);
  for (let i = 0; i < 4; i++) {
    const l = lights[i];
    const P = U.uPLp.value[i], Cc = U.uPLc.value[i];
    if (l && l.score < 120) { P.set(l.x, l.y, l.z, l.r); Cc.set(l.c0, l.c1, l.c2, 0); }
    else { P.set(0, 9999, 0, 1); Cc.set(0, 0, 0, 0); }
  }
}
export function lanternBlink(t) {
  // a slow double pulse, the signal from the bottom
  const c = t % 3.4;
  const pulse = Math.exp(-Math.pow((c - 0.3) / 0.12, 2)) + Math.exp(-Math.pow((c - 0.75) / 0.12, 2));
  return 0.35 + pulse * 1.2;
}

const lampPos = new THREE.Vector3(), tipPos = new THREE.Vector3(), q = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1), dirV = new THREE.Vector3();
function updateLamp() {
  const p = G.p;
  if (!p || G.phase === 'title') { U.uLampPos.value.w = 0; lampCone.visible = false; return; }
  lampPoint(diver, lampPos);
  basis(p.yaw, p.pitch, tf, tr);
  dirV.set(tf.x, tf.y - 0.12, tf.z).normalize();
  const lv = p.lampLevel;
  const range = TUNE.lampRange[lv], power = TUNE.lampPower[lv];
  const on = p.lampOn ? 1 : 0;
  U.uLampPos.value.set(lampPos.x, lampPos.y, lampPos.z, power * on);
  U.uLampDir.value.set(dirV.x, dirV.y, dirV.z, lv ? 0.8 : 0.84);
  U.uLampP.value.set(range, lv ? 0.94 : 0.955, 0, 0);
  // the visible beam matters only once the sun is gone
  const dark = smoothstep(40, 160, -p.y);
  lampCone.visible = on && dark > 0.02;
  lampCone.position.copy(lampPos).addScaledVector(dirV, 0.4);
  q.setFromUnitVectors(zAxis, dirV);
  lampCone.quaternion.copy(q);
  const spread = Math.tan(Math.acos(lv ? 0.8 : 0.84)) * range * 0.55;
  lampCone.scale.set(spread, spread, range * 0.75);
  lampCone.material.uniforms.uK.value = dark * (lv ? 1.3 : 1.0);
  lampCone.material.uniforms.uAxis.value.copy(dirV);
}

// ---------------------------------------------------------------------------
// Event handling for presentation (sound, particles, HUD)
function handleEvents() {
  const ev = G.events;
  while (ev.length) {
    const e = ev.shift();
    hudEvent(e);
    audio.event(e, G, gfx.camera);
    switch (e.type) {
      case 'pickup': bubbleBurst(e.x, e.y + 0.3, e.z, 8, 0.6, 0.05); break;
      case 'hurt': cam.shake = Math.max(cam.shake, e.amount > 12 ? 1.4 : 0.8); break;
      case 'sandPuff': siltPuff(e.x, e.y, e.z, e.big ? 14 : 6, 1.2, 1.3); break;
      case 'jet': { const p = G.p; bubbleBurst(p.x, p.y, p.z, 24, 0.8, 0.07, 0.5); cam.shake = Math.max(cam.shake, 0.4); break; }
      case 'pod': bubbleBurst(e.x, e.y, e.z, 20, 0.8, 0.09); break;
      case 'eat': bubbleBurst(e.x, e.y, e.z, 6, 0.4, 0.05); break;
      case 'bump': siltPuff(G.p.x, G.p.y - 0.6, G.p.z, 4, 0.6, 0.9); cam.shake = Math.max(cam.shake, 0.3); break;
      case 'win': case 'lose': setTimeout(() => {}, 0); showEnd(); setBot(botWanted && false); break;
      case 'species': cam.shake = Math.max(cam.shake, 0.15); break;
      default: break;
    }
  }
}

// Ambient emitters: breath bubbles, vent columns, the wreck's air leak, flares
let breathT = 0, ventT = 0;
function emitAmbient(dt) {
  const p = G.p;
  if (G.phase === 'play' && p) {
    breathT -= dt;
    if (breathT <= 0) {
      const fast = p.o2 < p.o2Max * 0.25 || G.threat > 0.6;
      breathT = fast ? 1.8 : 3.4;
      const h = new THREE.Vector3(0, 1.05 - 0.35, 0.2);
      diver.userData.lean.localToWorld(h);
      bubbleBurst(h.x, h.y + 0.1, h.z, fast ? 5 : 8, 0.15, 0.05, 1.0);
      audio.event({ type: 'breath', fast }, G, gfx.camera);
    }
  }
  ventT -= dt;
  if (ventT <= 0) {
    ventT = 0.06;
    const cx = gfx.camera.position.x, cy = gfx.camera.position.y, cz = gfx.camera.position.z;
    for (const a of W.air) {
      if (a.kind === 'pod') continue;
      const d = Math.hypot(a.x - cx, a.y - cy, a.z - cz);
      if (d > 70) continue;
      const n = a.kind === 'wreck' ? 1 : 2;
      for (let i = 0; i < n; i++) bubbleBurst(a.x, a.y + 0.3, a.z, 1, a.kind === 'wreck' ? 0.6 : 1.4, a.kind === 'hot' ? 0.1 : 0.08, 1.6);
    }
  }
  for (const f of G.flares) if (Math.random() < 0.4) bubbleBurst(f.x, f.y, f.z, 1, 0.1, 0.04, 1.2);
}

// ---------------------------------------------------------------------------
let lastRenderSim = 0;
// the diver's glowing wake in the dark: six points dropped behind as you swim
let wakeT = 0, wakeI = 0;
function updateWake(dt) {
  const tr = sparks.material.uniforms.uTrail.value;
  for (const v of tr) v.w = Math.max(0, v.w - dt * 0.7);
  const p = G.p;
  if (!p || G.phase !== 'play') return;
  wakeT -= dt;
  const sp = Math.hypot(p.vx, p.vy, p.vz);
  if (wakeT <= 0 && sp > 1.2) {
    wakeT = 0.14;
    tr[wakeI].set(p.x - p.vx * 0.1, p.y - p.vy * 0.1, p.z - p.vz * 0.1, Math.min(1.2, 0.2 + sp * 0.16));
    wakeI = (wakeI + 1) % tr.length;
  }
}
function renderFrame(dt) {
  const r = gfx.renderer;
  r.info.reset();
  // when the simulation ran ahead without drawing (tests), let the camera catch up
  const simGap = G.time - lastRenderSim;
  lastRenderSim = G.time;
  if (simGap > 0.5) { dt = Math.min(simGap, 3); cam.init = false; }
  U.uTime.value = G.time;
  if (G.phase === 'title' || !G.p) placeTitleCamera(false);
  else if (G.ending) placeEndingCamera(dt || DT);
  else placePlayCamera(dt || DT);
  const cpos = gfx.camera.position;
  G.camPos.x = cpos.x; G.camPos.y = cpos.y; G.camPos.z = cpos.z;
  dome.position.copy(cpos);
  updateEnv(gfx.camera, G.ending ? Math.min(0.6, G.ending.t * 0.05) : 0);
  if (G.ending) {
    const t = G.ending.t;
    U.uWave.value.set(LANTERN.x, LANTERN.y, LANTERN.z, t > 2 ? (t - 2) * 28 : -1);
    beam.visible = t > 1.5;
    beam.material.uniforms.uFront.value = Math.max(0, (t - 1.5) * 34);
    beam.material.uniforms.uK.value = Math.min(1, (t - 1.5) / 1.5);
  } else { U.uWave.value.w = -1; beam.visible = false; cam.endInit = false; }
  // each blink sends a ring of light across the floor
  {
    const c = G.time % 3.4;
    U.uPulse.value.set(LANTERN.x, LANTERN.y, LANTERN.z, c > 0.3 ? (c - 0.3) * 42 : 999);
  }
  cullTerrain(terrain, cpos, envState.fogFar);
  cullProps(cpos, envState.fogFar);
  // diver
  if (G.p && G.phase !== 'title') {
    diver.visible = true;
    poseDiver(diver, G.p, G.time, dt || DT);
    diver.updateMatrixWorld(true);
  } else diver.visible = false;
  updateLamp();
  assignLights();
  {
    const lu = props.lantern.material.uniforms;
    lu.uBlink.value = Math.max(0, lanternBlink(G.time) - 0.35) / 1.2 + (G.ending ? Math.min(1, G.ending.t / 4) * 0.6 : 0);
    lu.uOpen.value = G.ending ? smoothstep(1, 6, G.ending.t) : 0;
  }
  syncNodes();
  // glows and creatures
  glowBegin();
  drawCreatures(gfx.camera, envState.fogFar, G.time, G, glow);
  drawWorldGlows();
  glowEnd();
  // scan beam
  const sc = G.scan;
  if (G.p && sc && sc.active && sc.sp >= 0 && G.phase === 'play' && !G.ending) {
    scannerTip(diver, tipPos);
    dirV.set(sc.x - tipPos.x, sc.y - tipPos.y, sc.z - tipPos.z);
    const len = dirV.length();
    dirV.normalize();
    scanBeam.visible = sc.inRange && !G.scanned[sc.sp];
    scanBeam.position.copy(tipPos);
    scanBeam.quaternion.setFromUnitVectors(zAxis, dirV);
    scanBeam.scale.set(1, 1, len);
    scanBeam.material.uniforms.uProg.value = sc.prog;
    scanBeam.material.uniforms.uOn.value = 1;
    glow(sc.x, sc.y, sc.z, 1.6 + Math.sin(G.time * 12) * 0.3, 0.4, 1.0, 1.0, 0.6);
    glowEnd();
  } else scanBeam.visible = false;
  if (G.sonar) {
    sonarShell.visible = true;
    sonarShell.position.set(G.sonar.x, G.sonar.y, G.sonar.z);
    const rr = 2 + G.sonar.t * 55;
    sonarShell.scale.setScalar(rr);
    sonarShell.material.uniforms.uA.value = Math.max(0, 1 - G.sonar.t / 2.2);
    if (G.sonar.t > 2.2) sonarShell.visible = false;
  } else sonarShell.visible = false;
  snow.material.uniforms.uPx.value = gfx.renderer.getPixelRatio();
  sparks.material.uniforms.uPx.value = gfx.renderer.getPixelRatio();
  sparks.visible = cpos.y < -110;
  r.render(gfx.scene, gfx.camera);
  gfx.lastCalls = r.info.render.calls; gfx.lastTris = r.info.render.triangles;
  handleEvents();
  updateHud(dt || DT, project, gfx.camera);
}

const HEART_Y = floorH(LANTERN.x, LANTERN.z) + 7.0;
function drawWorldGlows() {
  const t = G.time;
  // the Lantern: visible from very far as a blinking point
  const b = lanternBlink(t) * (G.ending ? 1 + G.ending.t * 0.5 : 1);
  const cp = gfx.camera.position;
  const dl = Math.hypot(LANTERN.x - cp.x, LANTERN.y - cp.y, LANTERN.z - cp.z);
  const hy = HEART_Y;
  glow(LANTERN.x, hy, LANTERN.z, 6 + dl * 0.02, 1.0, 0.8, 0.45, 0.35 + b * 1.4);
  glow(LANTERN.x, hy, LANTERN.z, 30, 1.0, 0.7, 0.35, b * 0.35);
  if (dl > 60) glow(LANTERN.x, hy + 1, LANTERN.z, -(3 + dl * 0.03), 1.0, 0.85, 0.55, b * Math.min(1.5, dl / 120) * 1.4);
  // the wreck's beacon and floodlight
  const w = W.wreck;
  if (Math.sin(t * 3.2) > 0.6) glow(w.x, w.y + 4.4, w.z, 2.2, 1.0, 0.25, 0.2, 1.2);
  glow(w.x - 4.5, w.y + 0.3, w.z - 1.1, 2.4, 1.0, 0.95, 0.8, 0.6);
  // vents and their glow
  for (const v of VENTS) glow(v.x, (v.topY || v.y) + 0.5, v.z, 5, 1.0, 0.45, 0.15, 0.9);
  // material nodes shimmer so they read from a distance
  const p = G.p;
  for (const n of W.nodes) {
    if (!n.alive) continue;
    const dx = n.x - cp.x, dy = n.y - cp.y, dz = n.z - cp.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 60 * 60) continue;
    const tw = 0.55 + 0.45 * Math.sin(t * 3 + n.rot * 7);
    const c = n.type === 'glow' ? [0.3, 1.0, 1.0] : n.type === 'nodule' ? [0.7, 0.55, 1.0] : n.type === 'kelp' ? [1.0, 0.9, 0.4] : n.type === 'shell' ? [1.0, 0.75, 0.65] : [1.0, 0.95, 0.85];
    glow(n.x, n.y + 0.5, n.z, n.type === 'glow' ? 2.6 : 1.3, c[0], c[1], c[2], (n.type === 'glow' ? 0.8 : 0.45) * tw);
  }
  // flares
  for (const f of G.flares) {
    const k = f.t < 0.3 ? f.t / 0.3 : f.life - f.t < 1 ? f.life - f.t : 1;
    glow(f.x, f.y, f.z, 3 + Math.random() * 0.8, 1.0, 0.35, 0.15, 1.6 * k);
    glow(f.x, f.y, f.z, 12, 1.0, 0.3, 0.1, 0.35 * k);
  }
  // air pods glint
  for (const a of W.air) if (a.kind === 'pod' && a.cd <= 0) glow(a.x, a.y, a.z, 1.2, 0.8, 1.0, 1.0, 0.5);
  // ending: a column of light climbs the trench
  if (G.ending) {
    const et = G.ending.t;
    for (let i = 0; i < 40; i++) {
      const h = ((i * 37) % 100) / 100;
      const yy = LANTERN.y + h * Math.max(0, et - 2) * 30;
      if (yy > -5) continue;
      const a = i * 2.39 + t * 0.4;
      const rr = 3 + (i % 5) * 1.8 + h * 10;
      glow(LANTERN.x + Math.cos(a) * rr, yy, LANTERN.z + Math.sin(a) * rr, 2.2 + (i % 3), 0.5, 0.95, 1.0, 0.7);
    }
  }
}

// ---------------------------------------------------------------------------
function simTicks(n) {
  for (let i = 0; i < n; i++) {
    botTick(DT);
    tick();
    // keep the scan cone in step with the view even when nothing is drawn
    if (G.p && G.phase === 'play') {
      basis(G.p.yaw, G.p.pitch, G.camFwd, tr);
      if (!loopOn) { G.camPos.x = G.p.x - G.camFwd.x * 5; G.camPos.y = G.p.y + 0.6 - G.camFwd.y * 5; G.camPos.z = G.p.z - G.camFwd.z * 5; }
    }
    emitAmbient(DT);
    updateWake(DT);
    bubbles.update(DT, G.time);
    silt.update(DT, G.time);
    if (!loopOn && G.events.length > 120) G.events.splice(0, G.events.length - 60);
  }
  audio.update(G, gfx.camera, n * DT);
}

function frame(now) {
  if (!loopOn) return;
  requestAnimationFrame(frame);
  const ms = Math.min(250, now - lastFrame);
  lastFrame = now;
  acc += ms / 1000;
  let n = Math.floor(acc / DT);
  if (n > 15) { n = 15; acc = 0; } else acc -= n * DT;
  simTicks(n);
  if (G.phase === 'play' && G.p) {
    basis(G.p.yaw, G.p.pitch, G.camFwd, tr);
  }
  renderFrame(ms / 1000);
  adaptResolution(ms);
}

// ---------------------------------------------------------------------------
// Hooks for the test rig
GAME.start = () => { beginFromTitle(true); };
GAME.step = (s) => { simTicks(Math.max(0, Math.round(s / DT))); };
GAME.render = () => { renderFrame(DT); };
GAME.bot = (on) => { botWanted = !!on; setBot(!!on); };
GAME.state = () => {
  const p = G.p;
  return {
    phase: G.phase, time: +G.time.toFixed(2), playTime: +G.playTime.toFixed(2), score: G.score, over: G.over, win: G.win, cause: G.cause,
    depthM: p ? Math.round(metres(p.y)) : 0, maxDepthM: Math.round(G.maxDepthM), zone: G.zone,
    o2: p ? +p.o2.toFixed(1) : 0, hull: p ? +p.hull.toFixed(1) : 0, species: G.scannedCount, crafted: G.craftedCount,
    inv: G.inv, upgrades: G.crafted ? Object.keys(G.crafted) : [], ending: !!G.ending, bot: botState.goal ? botState.goal.kind : '',
    bites: G.stats.bites, stings: G.stats.stings,
  };
};
GAME.debug = () => { const g = botState.goal; const p = G.p; return g ? `${g.kind}${g.sp !== undefined ? ':' + g.sp : ''}${g.node ? ':' + g.node.type : ''} d=${Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z).toFixed(0)} p=(${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)})` : 'none'; };
GAME.dbg = { eco, gfx, props, G, audio };
GAME.breakdown = () => {
  const out = [];
  gfx.scene.traverseVisible((o) => {
    if (!o.isMesh && !o.isPoints) return;
    const g = o.geometry;
    const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    const inst = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1;
    out.push([o.name || o.material.type + ':' + (g.attributes.position.count), Math.round(n * inst), inst]);
  });
  out.sort((a, b) => b[1] - a[1]);
  return out.slice(0, 14);
};
GAME.stats = () => ({ calls: gfx.lastCalls, triangles: gfx.lastTris });
GAME.scene = (name) => { stageScene(name, { beginFromTitle: () => beginFromTitle(true), cam, showEnd, setBot }); clearToasts(); };

boot();
