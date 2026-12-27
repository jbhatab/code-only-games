// Shared game state, the seeded random source and the noise queue.

export const TICK = 1 / 60;

export function makeRng(seed) {
  let s = seed >>> 0 || 1;
  const r = () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.seed = (v) => { s = v >>> 0 || 1; };
  return r;
}

export const rng = makeRng(1962);

export const G = {
  phase: 'title',
  time: 0,
  ticks: 0,
  ending: null,
  score: 0,
  runs: 0,
  test: false,
  phone: false,
  power: false,
  keys: new Set(),
  clockHours: [3, 7, 9, 5],
  clocksSeen: [false, false, false, false],
  record: false,
  safeOpen: false,
  dials: [0, 0, 0, 0],
  breakers: [false, false, false, false],
  lamps: [false, false, false, false, false],
  breakerThrows: 0,
  breakerSolved: false,
  shutter: 0,
  shutterRunning: false,
  chainOff: false,
  radiogramOn: false,
  taken: new Set(),
  noiseTotal: 0,
  hides: 0,
  caught: 0,
  objective: '',
  objectiveT: 0,
  thunderMask: 0,
  lightning: 0,
  moon: 1,
  silence: 0,
  sensitivity: 1,
  ui: null,
  note: null,
  shake: 0,
  fade: 0,
  sting: 0,
  scares: [],
  messages: [],
  events: [],
};

// ---------------------------------------------------------------- noise
// A noise is a place and a radius in metres: how far away it can be heard in an open room.
export const noises = [];
export const playerNoises = [];
export function emitNoise(x, z, radius, src, label) {
  const masked = src === 'player' ? radius * (1 - 0.55 * G.thunderMask) : radius;
  const n = { x, z, r: masked, src, label: label || '', t: G.time, heard: false };
  noises.push(n);
  if (src === 'player') {
    if (label !== 'breath') G.noiseTotal += masked;
    playerNoises.push(n);
    if (playerNoises.length > 12) playerNoises.shift();
  }
}

export function say(text, secs) {
  G.messages.push({ text, t: G.time, d: secs || 3 });
  if (G.messages.length > 3) G.messages.shift();
}

export function setObjective(text) {
  if (G.objective === text) return;
  G.objective = text; G.objectiveT = G.time;
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
export function wrapAngle(d) {
  if (!Number.isFinite(d)) return 0;
  d = (d + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}
export function angDiff(a, b) { return wrapAngle(b - a); }
