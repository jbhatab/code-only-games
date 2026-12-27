// What the player can use, how it is chosen from where they look, and what using it does.
// Also the logic of the two puzzles: the safe and the breaker board.
import { ITEMS, HIDES, SYMBOLS, SAFE_ORDER } from './layout.js';
import { doors, wallsCrossed, doorSide } from './world.js';
import { G, emitNoise, say, rng, setObjective } from './state.js';
import { input } from './input.js';
import { P, enterHide, leaveHide } from './player.js';
import { useDoor, doorLabel, doorById } from './doors.js';
import * as sfx from './audio.js';

export const targets = [];
export const WIRING = [[0, 1], [1, 2, 3], [3, 4], [0, 2]];
export const LAMP_NAMES = ['LOBBY', 'GALLERY', 'BALLROOM', 'KITCHEN', 'SHUTTER'];
export const HOURS = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function buildTargets() {
  targets.length = 0;
  for (const it of ITEMS) {
    targets.push({ type: 'item', ref: it, x: it.p[0], y: it.p[1], z: it.p[2], reach: it.kind === 'clock' ? 2.6 : 1.9 });
  }
  for (const d of doors) {
    if (d.type === 'arch') continue;
    targets.push({ type: 'door', ref: d, x: d.x, y: 1.15, z: d.z, reach: 1.9 });
  }
  for (const h of HIDES) {
    const ex = (h.eye[0] + h.at[0]) / 2, ez = (h.eye[2] + h.at[1]) / 2;
    targets.push({ type: 'hide', ref: h, x: ex, y: h.low ? 0.8 : 1.2, z: ez, reach: 1.7 });
  }
}

export function resetPuzzles() {
  // four different hours for the four clocks
  const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  for (let k = 0; k < 4; k++) { const i = Math.floor(rng() * pool.length); G.clockHours[k] = pool.splice(i, 1)[0]; }
  G.clocksSeen = [false, false, false, false];
  G.dials = [12, 12, 12, 12];
  G.safeOpen = false; G.safeEmpty = false;
  // breaker board: start from all lamps lit and undo two or three levers
  G.breakers = [false, false, false, false];
  G.lamps = [true, true, true, true, true];
  const subsets = [[0, 1], [1, 3], [0, 2], [2, 3], [0, 1, 3], [1, 2, 3], [0, 2, 3]];
  G.breakerSolution = subsets[Math.floor(rng() * subsets.length)];
  for (const l of G.breakerSolution) for (const k of WIRING[l]) G.lamps[k] = !G.lamps[k];
  G.breakerThrows = 0; G.breakerSolved = false;
}

const fwd = { x: 0, y: 0, z: 0 };
export function viewDir() {
  const cp = Math.cos(P.pitch);
  fwd.x = -Math.sin(P.yaw) * cp; fwd.y = Math.sin(P.pitch); fwd.z = -Math.cos(P.yaw) * cp;
  return fwd;
}

function available(t) {
  if (t.type === 'item') {
    const it = t.ref;
    if (G.taken.has(it.id)) return false;
    if (it.kind === 'radiogram' && G.radiogramOn) return false;
  }
  return true;
}

let current = null;
export function currentTarget() { return current; }

export function pickTarget() {
  if (G.phase !== 'play' || G.ui || P.caughtT > 0) { current = null; return null; }
  if (P.hidden) { current = P.hideDir === 0 ? { type: 'leave', ref: P.hidden } : null; return current; }
  const f = viewDir();
  const ex = P.camX, ey = P.camY, ez = P.camZ;
  let best = null, bestScore = -1e9;
  for (const t of targets) {
    if (!available(t)) continue;
    const dx = t.x - ex, dy = t.y - ey, dz = t.z - ez;
    const d = Math.hypot(dx, dy, dz);
    if (d > t.reach) continue;
    const c = (dx * f.x + dy * f.y + dz * f.z) / (d || 1);
    const need = d < 0.9 ? 0.35 : d < 1.4 ? 0.7 : 0.84;
    if (c < need) continue;
    if (t.type !== 'door' && wallsCrossed(ex, ez, t.x, t.z) > 0) continue;
    const score = c * 2 - d * 0.35 + (t.type === 'item' ? 0.25 : 0);
    if (score > bestScore) { bestScore = score; best = t; }
  }
  current = best;
  return best;
}

export function targetLabel(t) {
  if (!t) return '';
  if (t.type === 'leave') return 'Leave';
  if (t.type === 'hide') return t.ref.curtain ? 'Hide' : t.ref.low ? 'Hide' : 'Hide';
  if (t.type === 'door') return doorLabel(t.ref, P.x, P.z);
  const it = t.ref;
  switch (it.kind) {
    case 'key': return 'Take';
    case 'battery': return 'Take';
    case 'clock': return G.clocksSeen[it.sym] ? 'Look' : 'Look';
    case 'note': return 'Read';
    case 'safe': return G.safeOpen ? 'Take' : 'Safe';
    case 'breaker': return G.breakerSolved ? 'Look' : 'Breakers';
    case 'shutter': return 'Switch';
    case 'radiogram': return 'Play';
  }
  return 'Use';
}

export function targetIcon(t) {
  if (!t) return '';
  if (t.type === 'leave' || t.type === 'hide') return 'hide';
  if (t.type === 'door') { const l = doorLabel(t.ref, P.x, P.z); return l === 'Locked' || l === 'Barred' ? 'lock' : l === 'Unlock' ? 'key' : 'door'; }
  const k = t.ref.kind;
  if (k === 'key') return 'key';
  if (k === 'clock') return 'eye';
  if (k === 'note') return 'note';
  return 'hand';
}

export function updateInteract() {
  pickTarget();
  if (input.pressed.has('notes') && !G.ui) { G.ui = 'notes'; sfx.paper(); return; }
  if (G.ui) { updateUI(); return; }
  if (!input.pressed.has('use') || !current) return;
  useTarget(current);
}

export function useTarget(t) {
  const slow = input.creep;
  if (t.type === 'leave') { leaveHide(); return; }
  if (t.type === 'hide') { enterHide(t.ref); return; }
  if (t.type === 'door') {
    if (t.ref.id === 'front') { useFront(); return; }
    useDoor(t.ref, P.x, P.z, slow);
    return;
  }
  const it = t.ref;
  switch (it.kind) {
    case 'key': {
      G.keys.add(it.key); G.taken.add(it.id);
      sfx.keys(); emitNoise(it.p[0], it.p[2], 2.5, 'player', 'keys');
      say(it.label + '.', 2.5);
      G.sensitivity = Math.min(1.45, G.sensitivity + 0.07);
      G.events.push('key:' + it.key);
      break;
    }
    case 'battery': {
      G.taken.add(it.id); P.battery = Math.min(1, P.battery + 0.55); P.light = true;
      sfx.battery(); emitNoise(it.p[0], it.p[2], 1.5, 'player', 'battery');
      say('Batteries. The beam steadies.', 2.5);
      break;
    }
    case 'clock': {
      const first = !G.clocksSeen[it.sym];
      G.clocksSeen[it.sym] = true;
      sfx.clockTick(it.p[0], it.p[1], it.p[2]);
      say('The ' + SYMBOLS[it.sym] + ' clock stopped at ' + G.clockHours[it.sym] + ".", 3.5);
      if (first) G.events.push('clock:' + it.sym);
      break;
    }
    case 'note': {
      G.ui = 'note'; G.note = it.text; sfx.paper();
      if (it.text === 'note_safe') G.readSafeNote = true;
      if (it.text === 'note_chart') G.readChart = true;
      break;
    }
    case 'safe': {
      if (!G.safeOpen) { G.ui = 'safe'; G.safeSeen = true; sfx.paper(); }
      else if (!G.safeEmpty) {
        G.safeEmpty = true; G.keys.add('master'); G.record = true; G.taken.add('safe');
        sfx.keys(); emitNoise(it.p[0], it.p[2], 2.5, 'player', 'keys');
        say('The master key, and a gramophone record.', 3.5);
        G.sensitivity = Math.min(1.45, G.sensitivity + 0.07);
        G.events.push('safe:taken');
      }
      break;
    }
    case 'breaker': {
      if (!G.breakerSolved) { G.ui = 'breaker'; }
      else say('The board hums. The power is on.', 2);
      break;
    }
    case 'shutter': {
      if (!G.power) { sfx.click(false); say('The shutter switch is dead. No power.', 2.5); G.events.push('shutter:dead'); }
      else if (G.shutter < 1 && !G.shutterRunning) { G.shutterRunning = true; sfx.click(true); G.events.push('shutter:start'); say('The motor grinds. Everything will hear this.', 3); }
      else if (G.shutter >= 1) say('The shutter is up.', 1.5);
      break;
    }
    case 'radiogram': {
      if (!G.power) { say('A radiogram. It needs power.', 2.5); sfx.click(false); }
      else if (!G.record) { say('A radiogram. There is no record on it.', 2.5); }
      else { G.radiogramOn = true; G.radiogramT = 0; G.events.push('waltz:start'); say('The needle drops. Now get away from it.', 3.5); sfx.needle(); }
      break;
    }
  }
}

function useFront() {
  if (!G.chainOff) {
    if (G.keys.has('master')) {
      G.chainOff = true; sfx.chain(); emitNoise(25, 1.2, 10, 'player', 'chain');
      say('The padlock opens. The chain slithers to the floor.', 3);
      G.events.push('chain:off');
      return;
    }
    sfx.chain(true); emitNoise(25, 1.2, 8, 'player', 'chain');
    say('Chained shut. The padlock needs the master key.', 3);
    G.events.push('front:chained');
    return;
  }
  if (G.shutter < 1) { sfx.rattle(25, 1.2, 1.0); say('The steel storm shutter is down outside.', 3); G.events.push('front:shutter'); return; }
  G.events.push('front:leave');
}

// ---------------------------------------------------------------- puzzles
function updateUI() {
  const back = input.pressed.has('back') || input.pressed.has('notes') && G.ui === 'notes';
  while (input.ui.length) {
    const a = input.ui.shift();
    if (a === 'close') { closeUI(); return; }
    if (G.ui === 'safe') {
      if (a.startsWith('dial:')) {
        const [, i, d] = a.split(':');
        const k = +i;
        G.dials[k] = ((G.dials[k] - 1 + (+d) + 12) % 12) + 1;
        sfx.dial(); emitNoise(1.9, 6.6, 1.4, 'player', 'dial');
        checkSafe();
      }
    } else if (G.ui === 'breaker') {
      if (a.startsWith('lever:')) throwLever(+a.split(':')[1]);
    } else if (a.startsWith('key:')) { /* ignore */ }
  }
  if (back || (input.pressed.has('use') && (G.ui === 'note' || G.ui === 'notes'))) closeUI();
}

export function closeUI() { G.ui = null; G.note = null; input.ui.length = 0; }

function checkSafe() {
  for (let i = 0; i < 4; i++) if (G.dials[i] !== G.clockHours[SAFE_ORDER[i]]) return;
  G.safeOpen = true;
  sfx.safeOpen(); emitNoise(1.9, 6.6, 6, 'player', 'safe');
  G.events.push('safe:open');
  setTimeoutTicks(() => { closeUI(); say('The safe door swings open.', 2.5); }, 0.9);
}

export function throwLever(i) {
  if (G.breakerSolved) return;
  G.breakers[i] = !G.breakers[i];
  for (const k of WIRING[i]) G.lamps[k] = !G.lamps[k];
  G.breakerThrows++;
  sfx.breaker(G.breakers[i]); emitNoise(61.5, 11.2, 26, 'player', 'breaker');
  G.events.push('lever');
  if (G.lamps.every(Boolean)) {
    G.breakerSolved = true;
    G.events.push('power:solved');
    setTimeoutTicks(() => { closeUI(); }, 1.4);
  }
}

// small timer helper that runs on simulation time
const timers = [];
export function setTimeoutTicks(fn, secs) { timers.push({ fn, t: G.time + secs }); }
export function updateTimers() {
  for (let k = timers.length - 1; k >= 0; k--) if (G.time >= timers[k].t) { const f = timers[k].fn; timers.splice(k, 1); f(); }
}
export function clearTimers() { timers.length = 0; }

export function solveBreakerPlan() {
  // brute force the fewest levers that light every lamp
  let best = null;
  for (let m = 0; m < 16; m++) {
    const l = G.lamps.slice();
    const set = [];
    for (let i = 0; i < 4; i++) if (m & (1 << i)) { set.push(i); for (const k of WIRING[i]) l[k] = !l[k]; }
    if (l.every(Boolean) && (!best || set.length < best.length)) best = set;
  }
  return best || [];
}
export { doorById, doorSide };
