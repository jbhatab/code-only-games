// The director: storm and lightning, objectives, the authored scares, the power coming back,
// the shutter motor, the radiogram, and how the night ends.
import { G, rng, say, setObjective, emitNoise, noises, playerNoises, clamp } from './state.js';
import { P, resetPlayer, syncCamera } from './player.js';
import { H, resetHunter, hunterPlace, hunterScript } from './hunter.js';
import { resetDoors, doorById, setDoor } from './doors.js';
import { resetPuzzles, clearTimers, updateTimers, setTimeoutTicks } from './interact.js';
import { roomIndex, doors, findPath } from './world.js';
import { HIDES } from './layout.js';
import { U } from './materials.js';
import * as sfx from './audio.js';

const W = { next: 5, pulses: [], thunderAt: -1, thunderAmp: 1, rumbleStart: -1, rumbleDur: 0 };
const S = {};
const R = roomIndex;

export function newGame(seed) {
  G.phase = 'play'; G.time = 0; G.ticks = 0; G.ending = null; G.score = 0;
  G.power = false; G.powerT = 0; G.keys = new Set(); G.record = false; G.taken = new Set();
  G.shutter = 0; G.shutterRunning = false; G.chainOff = false; G.radiogramOn = false; G.radiogramT = 0;
  G.noiseTotal = 0; G.hides = 0; G.sensitivity = 1; G.ui = null; G.note = null; G.shake = 0; G.fade = 0;
  G.messages = []; G.events = []; G.safeSeen = false; G.readSafeNote = false; G.readChart = false;
  G.silence = 0; G.silenceTarget = 0; G.mirrorGhost = -99; G.debrisFall = -1; G.shapeT = -99; G.motorNoiseT = 0; G.musicNoiseT = 0;
  G.objective = ''; G.lightning = 0; G.thunderMask = 0; G.heardCount = 0; G.heardPlayer = 0;
  rng.seed(seed !== undefined ? seed : (Math.random() * 1e9) | 0);
  noises.length = 0; playerNoises.length = 0;
  for (const h of HIDES) h.roomIndex = R[h.room];
  resetPuzzles(); clearTimers(); resetDoors(); resetPlayer(); resetHunter();
  for (const k of Object.keys(S)) delete S[k];
  W.next = 1.4; W.pulses.length = 0; W.thunderAt = -1; W.rumbleStart = -1;
  updateObjective(true);
  sfx.startAmbience();
}

// ---------------------------------------------------------------- lightning and thunder
export function flash(amp, thunderDelay) {
  const t = G.time;
  const n = 2 + (rng() * 3 | 0);
  for (let i = 0; i < n; i++) W.pulses.push({ t: t + i * (0.05 + rng() * 0.12), a: amp * (i === 0 ? 1 : 0.4 + rng() * 0.7) });
  W.thunderAt = t + (thunderDelay !== undefined ? thunderDelay : 0.4 + rng() * 3);
  W.thunderAmp = Math.min(1, 1.2 - (W.thunderAt - t) * 0.2);
  const a = rng() * Math.PI * 2;
  sfx.setBolt && sfx.setBolt(a);
  G.boltDir = a;
}

function weather(dt) {
  if (G.time >= W.next) { flash(0.6 + rng() * 0.6); W.next = G.time + 11 + rng() * 22; }
  let L = 0;
  for (let k = W.pulses.length - 1; k >= 0; k--) {
    const p = W.pulses[k];
    const age = G.time - p.t;
    if (age < 0) continue;
    if (age > 1.2) { W.pulses.splice(k, 1); continue; }
    L += p.a * Math.exp(-age * 9) * (age < 0.02 ? age / 0.02 : 1);
  }
  G.lightning = L;
  if (W.thunderAt > 0 && G.time >= W.thunderAt) {
    sfx.thunder(W.thunderAmp);
    W.rumbleStart = G.time; W.rumbleDur = 3.5 + rng() * 3; W.thunderAt = -1;
  }
  let m = 0;
  if (W.rumbleStart > 0) {
    const a = G.time - W.rumbleStart;
    m = a < 0.3 ? a / 0.3 : a < W.rumbleDur ? 1 : Math.max(0, 1 - (a - W.rumbleDur) / 2);
    if (a > W.rumbleDur + 2) W.rumbleStart = -1;
  }
  G.thunderMask = m * W.thunderAmp;
  U.uLightning.value = G.lightning;
  U.uMoon.value = 1.9 * (0.75 + 0.25 * Math.sin(G.time * 0.21) * Math.sin(G.time * 0.13 + 1.0));
  U.uTime.value = G.time;
  U.uPower.value = G.power ? 1 : 0;
}

// ---------------------------------------------------------------- objectives
function clocksFound() { return G.clocksSeen.filter(Boolean).length; }
export function updateObjective(force) {
  let o;
  if (G.radiogramOn) o = 'Get away from the music.';
  else if (G.shutter >= 1 && G.chainOff) o = 'The way is open. Leave.';
  else if (G.shutterRunning) o = G.chainOff ? 'Hold on until the shutter is up.' : 'Get the chain off the doors.';
  else if (G.power) o = G.chainOff ? 'Raise the shutter. Or play the record in the ballroom.' : 'Raise the shutter and unchain the doors. Or play the record in the ballroom.';
  else if (G.safeEmpty) o = 'The shutter needs power. Find the boiler room, through the staff door.';
  else if (G.safeOpen) o = 'Take what is in the safe.';
  else if (G.keys.has('manager')) o = G.safeSeen || G.readSafeNote ? 'Find the four stopped clocks. ' + clocksFound() + ' of 4.'
    : P.room === roomIndex.manager ? 'Search the office. Something here is locked.' : "The manager's office is behind the front desk.";
  else if (G.keys.has('suite7')) o = P.room === roomIndex.suite7 ? 'Search Suite 7.' : 'Suite 7 is off the long gallery.';
  else o = 'The doors are chained. Search the front desk.';
  setObjective(o);
}

// ---------------------------------------------------------------- events from play
function events() {
  for (const e of G.events) {
    if (e === 'key:manager') startScare('walkPast');
    if (e === 'power:solved') startPower();
    if (e === 'front:leave') endGame('storm');
    if (e === 'safe:taken' || e === 'key:manager' || e === 'key:suite7') G.sensitivity = Math.min(1.45, G.sensitivity);
  }
  G.events.length = 0;
}

function startPower() {
  sfx.relays();
  setTimeoutTicks(() => {
    G.power = true; G.powerT = G.time; G.sensitivity = Math.min(1.5, G.sensitivity + 0.1);
    sfx.powerOn(); say('Somewhere a relay clacks. The bulbs crawl to a dull amber.', 3.5);
  }, 1.1);
  setTimeoutTicks(() => {
    sfx.radioBlurt(21.6, 1.0, 21.5);
    emitNoise(21.6, 21.5, 55, 'world', 'radio');
  }, 3.0);
}

// ---------------------------------------------------------------- the authored scares
function startScare(name) { if (S[name]) return; S[name] = { t0: G.time, step: 0 }; }
function at(s, secs) { if (s.step <= secs * 1000 && G.time - s.t0 >= secs) { s.step = secs * 1000 + 1; return true; } return false; }

function scares(dt) {
  const room = P.room;
  // 1. the first click: the storm drains away, then something clicks right behind you
  if (!S.firstClick && room === R.gallery && G.time > 3) startScare('firstClick');
  if (S.firstClick) {
    const s = S.firstClick;
    if (at(s, 0)) G.silenceTarget = 1;
    if (at(s, 3.4)) {
      const bx = P.x + Math.sin(P.yaw) * 2.2, bz = P.z + Math.cos(P.yaw) * 2.2;
      sfx.phantomClick(bx, 1.7, bz);
    }
    if (at(s, 4.6)) G.silenceTarget = 0;
  }
  // 2. something walks past suite 7 while you are inside it
  if (S.walkPast && !S.walkPast.done) {
    const s = S.walkPast;
    if (at(s, 0)) { s.ok = H.state === 'still' && H.dist > 9 && P.room === R.suite7; if (!s.ok) s.done = true; }
    if (s.ok && at(s, 0.8)) {
      const d = doorById('d_s7');
      if (d.open > 0.5 && Math.hypot(P.x - d.x, P.z - d.z) > 1.6) setDoor(d, false, true, 'script');
      G.silenceTarget = 0.7;
    }
    if (s.ok && at(s, 3.0)) {
      hunterPlace(3.5, 15.6, -Math.PI / 2);
      hunterScript([[10, 15.5], [18.5, 15.75], [24, 15.6], [31, 15.9]], 1.0, () => { G.silenceTarget = 0; });
    }
    if (s.ok && G.time - s.t0 > 30) { s.done = true; G.silenceTarget = 0; }
  }
  // 3. the mirror in suite 7's bathroom shows what stands behind you
  if (!S.mirror && room === R.bath7) {
    const mx = 20.2, mz = 27.6;
    const dx = mx - P.x, dz = mz - P.z, d = Math.hypot(dx, dz);
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
    G.mirrorLook = (d < 2.8 && (dx * fx + dz * fz) / d > 0.86) ? (G.mirrorLook || 0) + dt : 0;
    if (G.mirrorLook > 0.9) { startScare('mirror'); }
  }
  if (S.mirror) {
    const s = S.mirror;
    if (at(s, 0)) { flash(1.4, 0.3); G.mirrorGhost = G.time; sfx.sting(1); }
  }
  // 4. the telephone rings in the empty telephone room
  if (!S.phone && G.clocksSeen[0] && (room === R.lounge || room === R.gallery) && H.dist > 8) startScare('phone');
  if (S.phone) {
    const s = S.phone;
    for (const t of [1.5, 5.0, 8.5]) if (at(s, t)) { sfx.phoneRing(48.5, 0.8, 5.5); emitNoise(48.5, 5.5, 34, 'world', 'phone'); }
  }
  // 5. one low chord from the locked ballroom
  if (!S.piano && room === R.gallery && Math.hypot(P.x - 29, P.z - 16) < 3.6 && doorById('d_ball').locked) startScare('piano');
  if (S.piano) {
    const s = S.piano;
    if (at(s, 0.9)) { sfx.pianoChord(22.8, 1.0, 29.8); G.silenceTarget = 0.8; }
    if (at(s, 6)) G.silenceTarget = 0;
  }
  // 6. the dining room ceiling gives way behind you
  if (!S.ceiling && room === R.dining && Math.hypot(P.x - 47, P.z - 24) < 4.2) startScare('ceiling');
  if (S.ceiling) {
    const s = S.ceiling;
    if (!s.drip) s.drip = 0;
    if (G.time - s.t0 < 2.6) { s.drip -= dt; if (s.drip <= 0) { s.drip = 0.45 - (G.time - s.t0) * 0.14; sfx.drip(47, 3.5, 24, 1); } }
    if (at(s, 2.7)) {
      let cx = 47, cz = 24;
      if (Math.hypot(P.x - cx, P.z - cz) < 1.5) { cx = P.x + Math.sin(P.yaw) * 2.0; cz = P.z + Math.cos(P.yaw) * 2.0; }
      G.debrisAt = [cx, cz]; G.debrisFall = G.time;
      sfx.plasterCrash(cx, 2.0, cz); emitNoise(cx, cz, 24, 'world', 'crash'); G.shake = 0.8;
    }
  }
  // 7. the light dies in the service passage and something breathes next to you
  if (!S.dead && room === R.service) startScare('dead');
  if (S.dead) {
    const s = S.dead;
    if (at(s, 0.2)) { P.lightOverride = 4.0; sfx.flashlightDie(); }
    if (at(s, 1.4)) { const lx = P.x + Math.cos(P.yaw) * -0.9, lz = P.z - Math.sin(P.yaw) * -0.9; sfx.breathNear(lx, 1.6, lz); }
    if (at(s, 3.6)) flash(0.9, 1.5);
  }
  // 8. a tall shape stands behind the lounge curtains when the lightning comes
  if (!S.shape && room === R.lounge && -Math.cos(P.yaw) < -0.6 && P.z < 9) startScare('shape');
  if (S.shape) { const s = S.shape; if (at(s, 0.3)) { flash(1.6, 0.8); sfx.sting(0.6); G.shapeT = G.time; } }

  G.silence += (G.silenceTarget - G.silence) * Math.min(1, dt * 1.6);
  G.shake = Math.max(0, G.shake - dt * 1.5);
}

// ---------------------------------------------------------------- the building settles
// The hunter only moves for sound. When it has stood too long, the old hotel makes one somewhere else.
const SETTLE = [
  [53.6, 10, 'pipes'], [53.6, 24, 'pipes'], [58.5, 13, 'pipes'], [48, 10.5, 'frame'], [4, 11, 'frame'], [12, 11, 'door'],
  [36, 4, 'frame'], [5, 22, 'door'], [11, 28, 'frame'], [58, 24, 'pots'], [58, 4.5, 'pipes'], [48.5, 4, 'frame'],
  [31, 30, 'glass'], [41, 27, 'frame'], [3, 4, 'frame'], [13, 5.5, 'door'], [26, 11, 'glass'],
];
const settlePath = [];
function segDist(ax, az, bx, bz, px, pz) {
  const sx = bx - ax, sz = bz - az, L2 = sx * sx + sz * sz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * sx + (pz - az) * sz) / L2));
  return Math.hypot(ax + sx * t - px, az + sz * t - pz);
}
function settle(dt) {
  if (H.state !== 'still' || G.radiogramOn) return;
  const limit = G.settleLimit || (G.settleLimit = 16 + rng() * 12);
  // standing over you it loses interest sooner
  const near = H.dist < 7 ? 0.35 : 1;
  if (H.stillT < limit * near) return;
  const cands = SETTLE.filter(([x, z]) => {
    const dh = Math.hypot(x - H.x, z - H.z), dp = Math.hypot(x - P.x, z - P.z);
    return dh > 7 && dh < 30 && dp > 10;
  });
  // never lure it through the player
  for (let k = cands.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); const t = cands[k]; cands[k] = cands[j]; cands[j] = t; }
  let pick = null, tries = 0;
  for (const c of cands) {
    // a few paths a tick at most: the search is the most expensive thing the simulation does
    if (++tries > 4) break;
    if (!findPath(H.x, H.z, c[0], c[1], settlePath)) continue;
    let px = H.x, pz = H.z, ok = true;
    const keep = Math.min(5, H.dist - 0.3);
    for (const [qx, qz] of settlePath) {
      if (segDist(px, pz, qx, qz, P.x, P.z) < keep) { ok = false; break; }
      px = qx; pz = qz;
    }
    if (ok) { pick = c; break; }
  }
  // nowhere to lure it this time: try again a while later (from the threshold actually in force, so a thing
  // standing near you does not search every path in the building on every tick)
  if (!pick) { H.stillT = limit * near * 0.5; return; }
  const [x, z, kind] = pick;
  sfx.worldNoise(kind, x, 1.5, z);
  emitNoise(x, z, 45, 'world', 'settle');
  H.stillT = 0; G.settleLimit = 16 + rng() * 14;
}

// ---------------------------------------------------------------- the shutter, the radiogram, the end
function machines(dt) {
  if (G.shutterRunning) {
    G.shutter = Math.min(1, G.shutter + dt / 8);
    G.motorNoiseT -= dt;
    if (G.motorNoiseT <= 0) { G.motorNoiseT = 0.6; emitNoise(24.5, 1.5, 48, 'world', 'motor'); }
    sfx.motor(true);
    if (G.shutter >= 1) { G.shutterRunning = false; sfx.motor(false); sfx.shutterStop(); say('The shutter is up. The storm is right there.', 3); }
  }
  if (G.radiogramOn) {
    G.radiogramT += dt;
    G.musicNoiseT -= dt;
    if (G.musicNoiseT <= 0) { G.musicNoiseT = 1.0; emitNoise(21.6, 21.5, 70, 'world', 'music'); }
  }
}

function fearAndEnd(dt) {
  const d = H.dist;
  let f = clamp((13 - d) / 11, 0, 1);
  if (H.state === 'still') f *= 0.45;
  if (H.state === 'go' && H.rush) f = Math.min(1, f + 0.35);
  if (H.state === 'found' || H.state === 'caught') f = 1;
  if (H.state === 'waltz') f *= 0.3;
  P.fear += (f - P.fear) * Math.min(1, dt * (f > P.fear ? 2.5 : 0.6));
  if (P.caughtT > 0) {
    G.fade = clamp((P.caughtT - 1.25) / 0.6, 0, 1);
    if (P.caughtT > 2.6) endGame('caught');
  }
  if (H.state === 'waltz' && H.waltz > 4 && P.caughtT === 0 && G.phase === 'play') endGame('waltz');
}

export function endGame(kind) {
  if (G.phase !== 'play') return;
  G.phase = 'over'; G.ending = kind; G.overClock = 0;
  const base = kind === 'waltz' ? 1500 : kind === 'storm' ? 1000 : 0;
  const clocks = clocksFound() * 50;
  const timeBonus = kind !== 'caught' ? Math.max(0, Math.round(700 - G.time * 1.5)) : 0;
  const quiet = kind !== 'caught' ? Math.max(0, 400 - (G.heardPlayer || 0) * 50) : 0;
  G.score = base + clocks + timeBonus + quiet + (kind === 'caught' ? G.keys.size * 40 : 0);
  try { const best = +(localStorage.getItem('saltglass.best') || 0); if (G.score > best) localStorage.setItem('saltglass.best', String(G.score)); G.best = Math.max(best, G.score); } catch (e) { G.best = G.score; }
  sfx.ending(kind);
}

export function updateDirector(dt) {
  if (G.phase === 'title') { weather(dt); return; }
  if (G.phase !== 'play') { weather(dt); return; }
  weather(dt);
  events();
  updateTimers();
  scares(dt);
  settle(dt);
  machines(dt);
  fearAndEnd(dt);
  if (G.ticks % 15 === 0) updateObjective();
}
export { W };
