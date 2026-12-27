// Dust to Snow: the game. Builds the world, runs the race in fixed 1/60 s
// ticks, draws it, and exposes the test hooks on window.GAME.
import * as THREE from 'three';
import { buildWorld, world, groundHeightFast, heightAt } from './world.js';
import { track, STEP, SURF, locate } from './track.js';
import { buildLine, line } from './ai.js';
import { atmo, makeSky, updateAtmo, buildEnvMaps } from './atmo.js';
import { makeNoiseTexture } from './textures.js';
import { Terrain } from './terrain.js';
import { makeRoadMaterial, buildRoad, buildRoadside, buildBridge, buildArches } from './road.js';
import { buildCarGeometry, buildWheelGeo, makeBodyMaterial, makeGhostMaterial, updateEnvBlend, numberTexture, numberDecalGeo } from './carmodel.js';
import { Props } from './props.js';
import { FX, SkidMarks } from './fx.js';
import { Post } from './post.js';
import { Input } from './input.js';
import { Race, PLAYER, NAMES } from './race.js';
import { ChaseCam } from './camera.js';
import { Hud } from './hud.js';
import { Sound } from './audio.js';
import { clamp, lerp, smoothstep, safeStorage } from './util.js';

const TEST = /[?&]test=1/.test(location.search);
const DT = 1 / 60;
const store = safeStorage();

// ---- quality ----------------------------------------------------------------------
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const phone = coarse || Math.min(innerWidth, innerHeight) < 560;
const Q = { phone, dprCap: phone ? 1.5 : 2, shadow: phone ? 1024 : 2048 };

// ---- page ----------------------------------------------------------------------------
const canvas = document.getElementById('c');
const hudRoot = document.getElementById('hud');
const hud = new Hud(hudRoot);
hud.setTouch(coarse);
const input = new Input(canvas);
const sound = new Sound();
try { sound.muted = store.get('dts.mute') === '1'; } catch (e) { /* fine */ }
hud.muteBtn.dataset.muted = sound.muted ? '1' : '0';

const G = {
  mode: 'loading', // loading, title, play, over
  race: null, input, ghostS: 0, showHints: true, onNote: null,
  time: 0, ticks: 0,
};

// ---- renderer and scene ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, alpha: false });
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xd9a982, 0.0003);
const camera = new THREE.PerspectiveCamera(60, 1, 0.4, 7000);
const post = new Post(renderer, Q);
let renderScale = 1;
let viewW = 1, viewH = 1, dpr = 1;

function resize() {
  viewW = Math.max(1, window.innerWidth); viewH = Math.max(1, window.innerHeight);
  dpr = Math.min(window.devicePixelRatio || 1, Q.dprCap);
  renderer.setPixelRatio(dpr);
  renderer.setSize(viewW, viewH, false);
  camera.aspect = viewW / viewH;
  camera.updateProjectionMatrix();
  post.setSize(viewW * dpr * renderScale, viewH * dpr * renderScale);
  cam.portrait = viewW / viewH < 0.8;
}
const cam = new ChaseCam();
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 60));
resize();

// lights: the sun (or moon), the sky, and your headlights
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadow, Q.shadow);
const SH = 32;
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 320 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0x9fb4cf, 0xb8834f, 1);
scene.add(hemi);
const head = new THREE.SpotLight(0xfff0d0, 0, 150, 0.58, 0.85, 1.1);
scene.add(head, head.target);

let noiseTex, envMaps, sky, terrain, props, fx, skid, roadPieces, bridge, arches, roadside;
let race;
const cars = []; // visuals
let wheelsHi, wheelsLo, blobs, ghostMesh, ghostMat;
const bodyMats = [];

// ---- car visuals ------------------------------------------------------------------------
const WX = [0.8, -0.8, 0.8, -0.8]; // mesh space: +x is the car's left
const WZ = [1.27, 1.27, -1.22, -1.22];
const m4 = new THREE.Matrix4(), m4b = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(1, 1, 1), e3 = new THREE.Euler();
const qPrev = new THREE.Quaternion(), qCur = new THREE.Quaternion();
const DIRT = [new THREE.Color('#b48e64'), new THREE.Color('#9a6a4a'), new THREE.Color('#3b2a1c'), new THREE.Color('#857d72'), new THREE.Color('#c9ced6')];

class CarVis {
  constructor(car, body, mat, decal) {
    this.car = car;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    this.body = new THREE.Mesh(body, mat);
    this.body.castShadow = true; this.body.receiveShadow = true;
    this.body.matrixAutoUpdate = false;
    this.group.add(this.body);
    this.decal = decal;
    if (decal) { decal.matrixAutoUpdate = false; this.group.add(decal); }
    this.mat = mat;
    this.prev = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, steer: 0, spin: [0, 0, 0, 0], comp: [0, 0, 0, 0] };
    this.dirt = 0;
    this.dirtCol = new THREE.Color().copy(DIRT[0]);
    this.snow = 0;
    scene.add(this.group);
    this.x = 0; this.y = 0; this.z = 0;
  }
  savePrev() {
    const c = this.car, p = this.prev;
    p.x = c.px; p.y = c.py; p.z = c.pz; p.qx = c.qx; p.qy = c.qy; p.qz = c.qz; p.qw = c.qw; p.steer = c.steerAngle;
    for (let i = 0; i < 4; i++) { p.spin[i] = c.wSpin[i]; p.comp[i] = c.wComp[i]; }
  }
  tickLook(dt) {
    // dirt and snow build up as you drive
    const c = this.car;
    const loose = c.surf !== SURF.TARMAC;
    const slide = Math.abs(c.slip) > 0.2 ? 2 : 1;
    this.dirt = clamp(this.dirt + dt * (loose ? 0.0025 * slide * Math.min(1, c.speed / 15) : -0.0008 * (atmo.wet > 0.4 ? 3 : 0)), 0, 1);
    this.dirtCol.lerp(DIRT[c.surf] || DIRT[0], dt * 0.08);
    this.snow = clamp(this.snow + dt * (atmo.snow * 0.02 - (c.speed > 30 ? 0.004 : 0)), 0, 0.85);
  }
  apply(alpha, wheels, base) {
    const c = this.car, p = this.prev, a = alpha;
    const x = p.x + (c.px - p.x) * a, y = p.y + (c.py - p.y) * a, z = p.z + (c.pz - p.z) * a;
    this.x = x; this.y = y; this.z = z;
    qPrev.set(p.qx, p.qy, p.qz, p.qw); qCur.set(c.qx, c.qy, c.qz, c.qw);
    qPrev.slerp(qCur, a);
    this.group.matrix.compose(v3.set(x, y, z), qPrev, s3.set(1, 1, 1));
    this.group.matrixWorldNeedsUpdate = true;
    this.group.updateMatrixWorld(true);
    // wheels
    const steer = p.steer + (c.steerAngle - p.steer) * a;
    for (let i = 0; i < 4; i++) {
      const comp = p.comp[i] + (c.wComp[i] - p.comp[i]) * a;
      const spin = p.spin[i] + (c.wSpin[i] - p.spin[i]) * a;
      const wy = 0.14 - 0.4 + (c.wContact[i] ? comp : 0);
      const left = WX[i] > 0;
      e3.set(spin * (left ? 1 : -1), (i < 2 ? -steer : 0) + (left ? 0 : Math.PI), 0, 'YXZ');
      q4.setFromEuler(e3);
      m4b.compose(v3.set(WX[i] * 1.0, wy, WZ[i]), q4, s3);
      m4.multiplyMatrices(this.group.matrixWorld, m4b);
      wheels.setMatrixAt(base + i, m4);
    }
    // per car material values
    const u = this.mat.userData.u;
    u.uDirt.value.set(this.dirtCol.r, this.dirtCol.g, this.dirtCol.b, this.dirt);
    u.uSnowCar.value = this.snow;
    u.uHead.value = atmo.head;
    u.uPod.value = smoothstep(0.5, 1, atmo.head);
    u.uBrake.value = c.input.brake > 0.1 || c.input.handbrake > 0.5 ? 1 : 0;
  }
}

// ---- building everything ------------------------------------------------------------
const nextFrame = () => new Promise((r) => (TEST ? r() : requestAnimationFrame(() => r())));

async function build() {
  hud.setLoading(0.05, 'Laying out the road');
  await nextFrame();
  buildWorld();
  buildLine();
  hud.initTrack();
  hud.setLoading(0.2, 'Raising the mountain');
  await nextFrame();
  noiseTex = makeNoiseTexture(256);
  atmo.u.uNoise.value = noiseTex;
  post.final.uniforms.uNoise.value = noiseTex;
  envMaps = buildEnvMaps(renderer, noiseTex);
  sky = makeSky(noiseTex);
  scene.add(sky);
  terrain = new Terrain(scene, noiseTex, Q);
  hud.setLoading(0.4, 'Paving the road');
  await nextFrame();
  const roadMat = makeRoadMaterial(noiseTex, envMaps);
  bodyMats.push(roadMat);
  roadPieces = buildRoad(scene, roadMat);
  roadside = buildRoadside(scene, noiseTex);
  bridge = buildBridge(scene, envMaps);
  arches = buildArches(scene);
  hud.setLoading(0.55, 'Planting the forest');
  await nextFrame();
  props = new Props(scene, Q);
  fx = new FX(scene, noiseTex, Q);
  fx.staticLamps = arches.finish.lamps;
  skid = new SkidMarks(scene, Q.phone ? 1400 : 2600);
  hud.setLoading(0.65, 'Building six cars');
  await nextFrame();
  race = new Race();
  G.race = race;
  const wheelHi = buildWheelGeo(true), wheelLo = buildWheelGeo(false);
  const wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
  wheelsHi = new THREE.InstancedMesh(wheelHi, wheelMat, 4);
  wheelsLo = new THREE.InstancedMesh(wheelLo, wheelMat, 20);
  for (const w of [wheelsHi, wheelsLo]) { w.castShadow = true; w.receiveShadow = true; w.frustumCulled = false; w.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(w); }
  const decalGeo = numberDecalGeo();
  for (let i = 0; i < 6; i++) {
    const isP = i === PLAYER;
    const liv = isP ? 0 : i + 1;
    const geo = buildCarGeometry(liv, isP);
    const mat = makeBodyMaterial(envMaps, liv);
    bodyMats.push(mat);
    const dmat = new THREE.MeshStandardMaterial({ map: numberTexture(geo.num, geo.liv), transparent: true, alphaTest: 0.4, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
    const decal = new THREE.Mesh(decalGeo, dmat);
    cars.push(new CarVis(race.cars[i], geo.body, mat, decal));
  }
  // soft contact shadows under the cars
  const blobGeo = new THREE.PlaneGeometry(2.4, 4.8);
  blobGeo.rotateX(-Math.PI / 2);
  const blobMat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; attribute float aO; varying float vO;\n#include <common>\nvoid main(){ vUv = uv; vO = 1.0; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; varying float vO; void main(){ vec2 p = (vUv - 0.5) * 2.0; float d = length(p * vec2(1.0, 1.0)); float a = (1.0 - smoothstep(0.35, 1.0, d)) * 0.55; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }',
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  blobs = new THREE.InstancedMesh(blobGeo, blobMat, 6);
  blobs.frustumCulled = false;
  blobs.renderOrder = 1;
  scene.add(blobs);
  // the ghost of your best run
  ghostMat = makeGhostMaterial();
  ghostMesh = new THREE.Mesh(buildCarGeometry(0, false).body, ghostMat);
  ghostMesh.matrixAutoUpdate = false;
  ghostMesh.visible = false;
  ghostMesh.renderOrder = 7;
  scene.add(ghostMesh);
  hud.setLoading(0.8, 'Warming up the engines');
  await nextFrame();
  toTitle();
  // build the land around the start and compile every shader before play
  warm();
  hud.setLoading(1, '');
  await nextFrame();
}

// Render once at a few places so every material and pass is compiled now,
// not in the middle of a corner.
function warm() {
  const P = race.player;
  const keep = { s: P.s };
  void keep;
  atmo.flash = 0;
  try { renderer.compile(scene, camera); } catch (e) { /* fine */ }
  // a night storm frame and a day frame exercise every branch and light
  for (const s of [7600, 4600, 0]) {
    updateAtmo(s, 0, camera, sky);
    fx.rain.visible = true; fx.snow.visible = true; ghostMesh.visible = true; fx.bolt.visible = true;
    renderFrame(0, true);
  }
  ghostMesh.visible = false; fx.bolt.visible = false;
}

// ---- game flow ------------------------------------------------------------------------
function placeAll() {
  for (const v of cars) v.savePrev();
}

function toTitle() {
  race.reset();
  race.practice = false;
  G.mode = 'title';
  hud.setMode('title');
  hud.showBest(race.best);
  cam.setMode('title');
  cam.snap();
  skid && skid.clear();
  for (const v of cars) { v.dirt = 0; v.snow = 0; v.dirtCol.copy(DIRT[0]); }
  settle(40);
  placeAll();
  sectionIdx = -1;
}

// a few ticks so the cars sit on their springs
function settle(n) {
  for (let i = 0; i < n; i++) {
    for (const c of race.cars) { c.input.steer = 0; c.input.throttle = 0; c.input.brake = 1; c.input.handbrake = 0; c.hold = true; c.step(DT); }
  }
  cam.update(race.player, DT, 0);
}

function startRace() {
  if (G.mode === 'loading') return;
  sound.unlock();
  if (G.mode === 'over') { race.reset(); race.practice = false; skid.clear(); for (const v of cars) { v.dirt = 0; v.snow = 0; } settle(20); placeAll(); }
  if (G.mode !== 'title' && G.mode !== 'over') return;
  race.start();
  G.mode = 'play';
  hud.setMode('play');
  cam.setMode('chase', true);
  sectionIdx = -1;
}

function endRace() {
  G.mode = 'over';
  hud.showEnd(race, race.best, G.newBest);
  hud.setMode('over');
  cam.setMode('finish', true);
}

hud.goBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); startRace(); });
hud.title.addEventListener('pointerdown', (e) => { e.preventDefault(); startRace(); });
hud.againBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); startRace(); });
hud.end.addEventListener('pointerdown', (e) => { if (G.endT > 1.2) { e.preventDefault(); startRace(); } });
hud.muteBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); toggleMute(); });
canvas.addEventListener('pointerdown', () => sound.unlock());
function toggleMute() {
  sound.unlock();
  sound.setMuted(!sound.muted);
  hud.muteBtn.dataset.muted = sound.muted ? '1' : '0';
  store.set('dts.mute', sound.muted ? '1' : '0');
}
input.onAction = (a) => {
  sound.unlock();
  if (a === 'mute') toggleMute();
  else if (a === 'reset') { if (G.mode === 'play') race.manualReset(); }
  else if (a === 'primary') { if (G.mode === 'title' || (G.mode === 'over' && G.endT > 1)) startRace(); }
};
window.addEventListener('keydown', (e) => {
  if (G.mode === 'title' && (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W')) startRace();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && sound.ctx) sound.ctx.suspend().catch(() => {}); else if (sound.ctx && sound.ok) sound.ctx.resume().catch(() => {}); });

// ---- the fixed tick -------------------------------------------------------------------------
let sectionIdx = -1;
G.endT = 0;
G.newBest = false;
let lastGear = 1;
let flareT = 0;

function tick() {
  const P = race.player;
  G.ticks++;
  G.time += DT;
  for (const v of cars) v.savePrev();
  cam.savePrev();
  // the bot drives through the same controls a player uses
  if (input.botOn) {
    if (race.phase === 'racing' || race.phase === 'finished') race.botDriver.drive(DT, race.cars, input.bot, true);
    else { input.bot.steer = 0; input.bot.throttle = race.phase === 'countdown' ? 0.6 : 0; input.bot.brake = 0; input.bot.handbrake = 0; }
  }
  input.update(DT, P.speed);
  race.tick(DT, G.mode === 'play' || G.mode === 'over' ? input : null);
  // events
  for (const ev of race.events) handleEvent(ev);
  race.events.length = 0;
  if (G.mode === 'play' && race.phase === 'over') endRace();
  if (G.mode === 'over') G.endT += DT; else G.endT = 0;
  // sections: name card and music key
  let si = 0;
  while (si < track.sections.length - 1 && P.s >= track.sections[si + 1].s0) si++;
  if (si !== sectionIdx) {
    if (sectionIdx >= 0 && G.mode === 'play') hud.toast(track.sections[si].name.toUpperCase(), 'sec');
    sectionIdx = si;
    sound.setSection(si);
  }
  // effects from every car near the camera
  const cp = cam.pos;
  for (let i = 0; i < 6; i++) {
    const c = race.cars[i];
    const dx = c.px - cp.x, dz = c.pz - cp.z;
    if (dx * dx + dz * dz < 200 * 200) {
      fx.emitCar(c, i === PLAYER, DT, Q.phone ? 0.6 : 1);
      skid.add(c, G.time);
    }
    cars[i].tickLook(DT);
  }
  if (P.gear > lastGear && P.rpm > 0.3) fx.backfire(P);
  lastGear = P.gear;
  fx.ambient(cp, DT, Q.phone ? 0.6 : 1);
  fx.step(DT, cp, cam.vel);
  for (let i = fx.thunder.length - 1; i >= 0; i--) {
    if (fx.thunder[i].delay <= 0) { sound.thunder(fx.thunder[i].power); fx.thunder.splice(i, 1); }
  }
  // camera
  const rough = P.surf === SURF.TARMAC ? 0.15 : P.surf === SURF.SNOW ? 0.5 : 1;
  cam.update(P, DT, P.grounded ? rough : 0);
  flareT += DT;
}

function handleEvent(ev) {
  const P = race.player;
  switch (ev.type) {
    case 'count': hud.bigMsg(String(ev.n), 'count', 0.9); sound.beep(false); break;
    case 'go': hud.bigMsg('GO', 'go', 0.9); sound.beep(true); break;
    case 'cp': {
      hud.bigMsg('+' + Math.round(ev.add) + ' s', 'cp', 1.4);
      if (ev.delta !== null && ev.delta !== undefined) hud.toast((ev.delta <= 0 ? '' : '+') + ev.delta.toFixed(1) + ' s on your best', ev.delta <= 0 ? 'good' : 'bad');
      sound.chime('cp');
      break;
    }
    case 'timeout': sound.chime('timeout'); break;
    case 'finish': sound.chime(ev.pos === 1 ? 'win' : 'lose'); hud.bigMsg(ev.pos === 1 ? 'SUMMIT' : ['', '', '2nd', '3rd', '4th', '5th', '6th'][ev.pos], ev.pos === 1 ? 'win' : 'lose', 2.6); cam.setMode('finish', true); break;
    case 'newBest': G.newBest = true; break;
    case 'pass': if (race.t > 4) { hud.toast('P' + ev.pos, 'good'); sound.chime('pass'); } break;
    case 'passed': if (race.t > 4) { hud.toast('P' + ev.pos, 'bad'); sound.chime('passed'); } break;
    case 'air': if (ev.t > 0.8) hud.toast('Air ' + ev.t.toFixed(1) + ' s', 'good'); break;
    case 'drift': if (ev.m > 80) hud.toast('Slide ' + Math.round(ev.m) + ' m', 'good'); break;
    case 'hit':
      sound.impact(ev.v);
      cam.impact(ev.v);
      fx.sparks(P.px + P.fx * 1.5, P.py, P.pz + P.fz * 1.5, P.vx, P.vz, Math.min(24, Math.round(ev.v * 2)));
      break;
    case 'land': {
      const c = race.cars[ev.id];
      fx.landingPuff(c, c.surf);
      if (ev.id === PLAYER) { cam.land(Math.min(1.2, ev.power)); sound.land(Math.min(1, ev.power)); }
      break;
    }
    case 'reset': hud.toast('Back on the road', ''); break;
    default: break;
  }
}
G.onNote = (n) => { if (G.mode === 'play') sound.call(n); };

// ---- drawing ------------------------------------------------------------------------------
const lightDir = new THREE.Vector3();
const floodDir = new THREE.Vector3();
const FLOOD_COL = new THREE.Color(1.0, 0.68, 0.42);
const FLOOD_GROUND = new THREE.Color(0.55, 0.45, 0.4);
const ambient = new THREE.Color();
const sunScreen = new THREE.Vector3();
const ghostPose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
const ahead = new THREE.Vector3();
const GRADE = [ // s, gain rgb, lift rgb, saturation, contrast, vignette
  [0, [1.05, 1.0, 0.92], [0.02, 0.01, 0.0], 1.08, 1.06],
  [2200, [1.03, 0.99, 0.95], [0.015, 0.008, 0.01], 0.94, 1.08],
  [3700, [1.01, 0.97, 0.98], [0.02, 0.005, 0.02], 0.98, 1.06],
  [4400, [0.96, 1.0, 1.02], [0.0, 0.012, 0.02], 0.95, 1.06],
  [6000, [0.98, 0.98, 1.06], [0.01, 0.005, 0.03], 1.0, 1.08],
  [7300, [0.94, 0.98, 1.1], [0.0, 0.008, 0.035], 0.95, 1.1],
];
const tmpG = { gain: [1, 1, 1], lift: [0, 0, 0], sat: 1, con: 1 };
function gradeAt(s) {
  let i = 0;
  while (i < GRADE.length - 2 && s > GRADE[i + 1][0]) i++;
  const A = GRADE[i], B = GRADE[i + 1];
  const t = smoothstep(A[0], B[0], s);
  for (let k = 0; k < 3; k++) { tmpG.gain[k] = lerp(A[1][k], B[1][k], t); tmpG.lift[k] = lerp(A[2][k], B[2][k], t); }
  tmpG.sat = lerp(A[3], B[3], t); tmpG.con = lerp(A[4], B[4], t);
  return tmpG;
}
const hp = { s: 0, d: 0, roadW: 0 };
const gloc = { s: 0, d: 0, idx: 0, t: 0 };
let ghostIdx = 0;

function terrainFocus() {
  const P = race.player;
  ahead.set(P.px + P.vx * 4, 0, P.pz + P.vz * 4);
}

function renderFrame(alpha, sync) {
  const P = race.player;
  // cars
  for (let i = 0; i < 6; i++) cars[i].apply(alpha, i === PLAYER ? wheelsHi : wheelsLo, i === PLAYER ? 0 : (i < PLAYER ? i : i - 1) * 4);
  wheelsHi.instanceMatrix.needsUpdate = true;
  wheelsLo.instanceMatrix.needsUpdate = true;
  // contact shadows
  for (let i = 0; i < 6; i++) {
    const v = cars[i], c = race.cars[i];
    const gh = groundHeightFast(v.x, v.z, c.idx, hp);
    const hgt = v.y - gh;
    const k = clamp(1 - (hgt - 0.5) / 3, 0.2, 1);
    e3.set(0, Math.atan2(c.fx, c.fz), 0);
    q4.setFromEuler(e3);
    m4.compose(v3.set(v.x, gh + 0.06, v.z), q4, s3.set(k, 1, k));
    blobs.setMatrixAt(i, m4);
  }
  blobs.instanceMatrix.needsUpdate = true;
  // the ghost
  G.ghostS = 0;
  ghostMesh.visible = false;
  if (race.best && (race.phase === 'racing' || race.phase === 'finished') && race.ghostAt(race.t, ghostPose)) {
    const dx = ghostPose.x - P.px, dz = ghostPose.z - P.pz;
    const d = Math.hypot(dx, dz);
    ghostMat.uniforms.uFade.value = smoothstep(2, 9, d) * (1 - smoothstep(250, 400, d));
    ghostMesh.visible = ghostMat.uniforms.uFade.value > 0.01;
    q4.set(ghostPose.qx, ghostPose.qy, ghostPose.qz, ghostPose.qw);
    ghostMesh.matrix.compose(v3.set(ghostPose.x, ghostPose.y, ghostPose.z), q4, s3.set(1, 1, 1));
    ghostMesh.matrixWorldNeedsUpdate = true;
    locate(ghostPose.x, ghostPose.z, ghostIdx, gloc);
    ghostIdx = gloc.idx;
    G.ghostS = gloc.s;
  }
  // camera
  cam.apply(camera, alpha);
  // light and weather for this place on the mountain
  updateAtmo(Math.max(0, P.s), G.time, camera, sky);
  fx.syncWeather();
  scene.fog.color.copy(atmo.fogColor);
  scene.fog.density = atmo.fogDensity;
  // the sun lights the scene; below the horizon the moon takes over, higher
  const sd = atmo.u.uSunDir.value;
  lightDir.copy(sd);
  if (atmo.sunElev < 8) {
    const lift = smoothstep(8, -4, atmo.sunElev);
    lightDir.y = lerp(Math.max(sd.y, 0.02), 0.55, lift);
    lightDir.normalize();
  }
  const fl = atmo.flash;
  sun.color.copy(atmo.u.uSunColor.value);
  sun.intensity = atmo.sunI * (1 - atmo.storm * 0.3) + fl * 2.5;
  hemi.color.copy(atmo.hemiSky);
  hemi.groundColor.copy(atmo.hemiGround);
  hemi.intensity = atmo.hemiI + fl * 2.0;
  // the summit floodlights take over the key light near the finish
  const fz = arches.finish;
  const fg = smoothstep(520, 160, Math.hypot(camera.position.x - fz.x, camera.position.z - fz.z));
  G.finishGlow = fg;
  if (fg > 0.001) {
    floodDir.set(fz.tz * 0.55 - fz.tx * 0.25, 0.8, -fz.tx * 0.55 - fz.tz * 0.25).normalize();
    lightDir.lerp(floodDir, fg).normalize();
    sun.color.lerp(FLOOD_COL, fg);
    sun.intensity = lerp(sun.intensity, 1.05, fg);
    hemi.intensity += fg * 0.12;
    hemi.groundColor.lerp(FLOOD_GROUND, fg * 0.6);
  }
  fx.staticOn = fg;
  const fx0 = cars[PLAYER];
  sun.target.position.set(fx0.x, fx0.y, fx0.z);
  // snap the shadow camera to its texels so edges do not crawl
  const texel = (SH * 2) / Q.shadow;
  sun.target.position.x = Math.round(sun.target.position.x / texel) * texel;
  sun.target.position.z = Math.round(sun.target.position.z / texel) * texel;
  sun.position.copy(sun.target.position).addScaledVector(lightDir, 150);
  sun.target.updateMatrixWorld();
  // headlights
  head.intensity = atmo.head * 520;
  head.position.set(fx0.x + P.fx * 2.1 + P.ux * 0.2, fx0.y + P.fy * 2.1 + P.uy * 0.2, fx0.z + P.fz * 2.1 + P.uz * 0.2);
  head.target.position.set(fx0.x + P.fx * 30 - P.ux * 1.5, fx0.y + P.fy * 30 - P.uy * 1.5, fx0.z + P.fz * 30 - P.uz * 1.5);
  head.target.updateMatrixWorld();
  atmo.u.uHeadPos.value.copy(head.position);
  atmo.u.uHeadDir.value.set(P.fx, P.fy - 0.05, P.fz).normalize();
  atmo.u.uHeadOn.value = atmo.head;
  fx.beam.position.copy(head.position);
  fx.beam.quaternion.copy(qPrev.set(P.qx, P.qy, P.qz, P.qw));
  fx.beam.rotateX(0.06);
  fx.beam.material.uniforms.uI.value = atmo.head * (0.35 + atmo.rain * 0.5 + atmo.snow * 0.8);
  fx.beam.visible = atmo.head > 0.05;
  updateEnvBlend(bodyMats);
  // terrain and props stream around the camera
  terrainFocus();
  if (sync) {
    for (let k = 0; k < 60; k++) if (terrain.update(camera.position, ahead, 0, true) === 0) break;
  } else terrain.update(camera.position, ahead, Q.phone ? 3 : 4, false);
  const yaw = Math.atan2(-camera.matrixWorld.elements[8], camera.matrixWorld.elements[10]);
  props.update(camera.position, yaw, sync ? 1e9 : Q.phone ? 2 : 3, sync);
  // road pieces beyond sight are skipped
  const cpx = camera.position.x, cpz = camera.position.z;
  for (const m of roadPieces) {
    const c = m.geometry.boundingSphere.center;
    const dx = c.x - cpx, dz = c.z - cpz;
    m.visible = dx * dx + dz * dz < 1700 * 1700;
  }
  for (const a of arches) {
    const i = Math.round(a.s / STEP);
    const dx = track.X[i] - cpx, dz = track.Z[i] - cpz;
    const d2 = dx * dx + dz * dz;
    const vis = d2 < 1200 * 1200;
    a.frame.visible = vis; a.banner.visible = vis;
    // the banner fades as the camera passes under it so it never fills the screen
    a.banner.material.opacity = smoothstep(9, 28, Math.sqrt(d2));
  }
  // lamp glows and particles
  for (const c of race.cars) c.visible = true;
  fx.updateFlares(race.cars, atmo.head, brakeOf, camera.position);
  ambient.copy(atmo.hemiSky).multiplyScalar(atmo.hemiI * 0.5).lerp(atmo.fogColor, 0.4);
  ambient.r += atmo.u.uSunColor.value.r * atmo.sunI * 0.08;
  ambient.g += atmo.u.uSunColor.value.g * atmo.sunI * 0.08;
  ambient.b += atmo.u.uSunColor.value.b * atmo.sunI * 0.08;
  fx.upload(ambient);
  skid.upload();
  // the final picture
  const pu = post.u;
  pu.uExposure.value = atmo.exposure;
  pu.uTime.value = G.time;
  pu.uRain.value = cam.mode === 'chase' ? atmo.rain : 0;
  pu.uSpeed.value = cam.mode === 'chase' ? clamp((P.speed - 25) / 30, 0, 1) : 0;
  pu.uFlash.value = fl;
  const gr = gradeAt(P.s);
  pu.uGain.value.set(gr.gain[0], gr.gain[1], gr.gain[2]);
  pu.uLift.value.set(gr.lift[0], gr.lift[1], gr.lift[2]);
  pu.uSat.value = gr.sat; pu.uContrast.value = gr.con;
  pu.uVignette.value = 0.32 + atmo.night * 0.15;
  // sun on screen: lens ghosts unless the land hides it
  let vis = 0;
  if (atmo.sunElev > -1 && atmo.u.uSunDir.value.y > -0.02) {
    sunScreen.copy(camera.position).addScaledVector(atmo.u.uSunDir.value, 1000).project(camera);
    if (sunScreen.z < 1 && Math.abs(sunScreen.x) < 1.3 && Math.abs(sunScreen.y) < 1.3) {
      vis = 1;
      for (const dist of [60, 200, 600]) {
        const x = camera.position.x + sd.x * dist, z = camera.position.z + sd.z * dist;
        if (heightAt(x, z, hp) > camera.position.y + sd.y * dist) { vis = 0; break; }
      }
      vis *= smoothstep(-1, 3, atmo.sunElev) * (1 - atmo.u.uCloud.value * 0.7);
    }
  }
  pu.uSun.value.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5, vis * 0.9);
  pu.uSunCol.value.copy(atmo.u.uSunColor.value);
  renderer.info.reset();
  post.render(scene, camera);
}
function brakeOf(c) { return c.input.brake > 0.1 || c.input.handbrake > 0.5 ? 1 : 0; }

// ---- main loop and speed control --------------------------------------------------------------
let acc = 0, last = 0, slowT = 0, fastT = 0, frameAvg = 16;
function loop(now) {
  requestAnimationFrame(loop);
  if (!last) last = now;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (G.mode === 'loading') return;
  acc += dt;
  let n = 0;
  while (acc >= DT && n < 6) { tick(); acc -= DT; n++; }
  if (n === 6) acc = 0;
  const t0 = performance.now();
  frameUpdate(dt);
  renderFrame(acc / DT, false);
  void t0;
  // lower the render scale when frames run slow, raise it back when fast
  frameAvg = frameAvg * 0.95 + dt * 1000 * 0.05;
  if (frameAvg > 19.5) { slowT += dt; fastT = 0; } else if (frameAvg < 15) { fastT += dt; slowT = 0; } else { slowT = 0; fastT = 0; }
  if (slowT > 0.6 && renderScale > 0.55) { renderScale = Math.max(0.55, renderScale - 0.1); slowT = 0; resize(); }
  if (fastT > 4 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.05); fastT = 0; resize(); }
}

// per drawn frame: HUD and sound
function frameUpdate(dt) {
  hud.update(dt, G);
  const P = race.player;
  sound.update(P, P.input, { rain: atmo.rain, storm: atmo.storm, racing: race.phase === 'racing' }, dt);
  const prog = P.s / track.length;
  sound.music(G.mode === 'play', clamp(0.25 + prog * 0.6 + (6 - race.pos) * 0.05, 0, 1));
}

// ---- test hooks -------------------------------------------------------------------------------
function stateJSON() {
  const P = race ? race.player : null;
  const phase = G.mode === 'over' ? 'over' : G.mode === 'play' ? 'play' : 'title';
  if (!race) return { phase: 'title', time: 0, score: 0, over: false, loading: true };
  const progress = clamp(P.s / race.finishS, 0, 1);
  const score = Math.round(progress * 1000 + (race.result === 'win' ? 2000 : race.finishPos ? (7 - race.finishPos) * 200 : 0));
  return {
    phase, time: +race.elapsed.toFixed(2), raceTime: +race.t.toFixed(2), score, over: G.mode === 'over',
    result: race.result || null,
    racePhase: race.phase,
    position: race.pos, finishPosition: race.finishPos || null,
    speedKmh: Math.round(P.speed * 3.6), gear: P.gear,
    distance: Math.round(P.s), length: Math.round(race.finishS), progress: +progress.toFixed(3),
    stormClock: +race.clock.toFixed(1), checkpoints: race.cp,
    section: track.sections[Math.max(0, sectionIdx)].name,
    offRoad: Math.abs(P.d) > 6, resets: race.stats.resets, hits: race.stats.hits,
    topKmh: Math.round(race.stats.top), drift: Math.round(race.stats.drift), air: +race.stats.air.toFixed(2),
    rivalsAhead: race.pos - 1,
    rivals: race.cars.filter((c) => c.id !== PLAYER).map((c) => ({ name: NAMES[c.id], distance: Math.round(c.s), finished: c.finished ? +c.finished.toFixed(1) : null })),
    bestTime: race.best ? +race.best.time.toFixed(2) : null,
    bot: input.botOn, renderScale,
  };
}

function setupScene(name) {
  const P = race.player;
  const place = (c, s, d, v) => {
    c.placeOnTrack(s, d);
    c.vx = c.fx * v; c.vz = c.fz * v;
    c.safeS = s;
  };
  input.botOn = true;
  hud.toasts.forEach((t) => t.el.remove()); hud.toasts.length = 0;
  if (name === 'hero') {
    toTitle();
    G.mode = 'title';
    hud.setMode('hero');
    cam.setMode('hero'); cam.snap();
    settle(30);
    for (let i = 0; i < 8; i++) tick();
    cam.snap(); cam.update(P, DT, 0); cam.savePrev();
    return;
  }
  race.reset();
  race.practice = true; // picture scenes never set a best time
  race.phase = 'racing';
  G.mode = 'play';
  hud.setMode('play');
  cam.setMode('chase');
  let s0, runTicks;
  if (name === 'peak') { s0 = 7700; runTicks = 150; }
  else if (name === 'end') { s0 = race.finishS - 140; runTicks = 60; }
  else { s0 = 2440; runTicks = 120; } // action: the red canyon esses, rivals close
  race.t = s0 / 34;
  race.cp = track.checkpoints.filter((c) => c < s0).length;
  race.clock = 40;
  // rivals spread around you
  const offs = name === 'end' ? [-20, -31, -44, -58, -72] : [34, 18, 9, -14, -26];
  let k = 0;
  for (let i = 0; i < 6; i++) {
    const c = race.cars[i];
    if (i === PLAYER) continue;
    place(c, s0 + offs[k], k % 2 ? 1.6 : -1.6, 30);
    k++;
  }
  place(P, s0, -0.5, 30);
  for (const c of race.cars) c.finished = 0;
  for (const v of cars) { v.dirt = name === 'action' ? 0.35 : 0.6; v.snow = name === 'peak' || name === 'end' ? 0.5 : 0; v.dirtCol.copy(DIRT[name === 'action' ? 1 : 4]); v.savePrev(); }
  cam.snap();
  cam.update(P, DT, 0);
  for (let i = 0; i < runTicks; i++) tick();
  if (name === 'peak') {
    // wait for the crest and the sky to light up
    for (let i = 0; i < 240 && !(P.grounded === 0 && P.airTime > 0.25); i++) tick();
    fx.strike(cam.pos);
    for (let i = 0; i < 3; i++) tick();
  }
  if (name === 'end') {
    for (let i = 0; i < 400 && G.mode !== 'over'; i++) tick();
    for (let i = 0; i < 300; i++) tick();
  }
}

window.GAME = {
  ready: false,
  startAt: 0.8,
  start() { if (G.mode === 'title' || G.mode === 'over') startRace(); },
  step(seconds) {
    if (!race) return;
    const n = Math.max(0, Math.round((seconds || 0) * 60));
    for (let i = 0; i < n; i++) tick();
    hud.update(n * DT, G);
  },
  render() { if (!race) return; hud.update(0, G); renderFrame(1, true); },
  bot(on) { input.botOn = !!on; },
  state() { return stateJSON(); },
  stats() { return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }; },
  scene(name) { if (race) setupScene(name); },
};

build().then(() => {
  if (TEST) { window.__dts = { fx, atmo, cam, race, renderer }; document.getElementById('hud').classList.add('still'); }
  window.GAME.ready = true;
  if (!TEST) requestAnimationFrame(loop);
}).catch((e) => {
  hud.setLoading(1, 'Could not start: ' + (e && e.message ? e.message : e));
  console.error(e);
});
