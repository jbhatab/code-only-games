// The road. It is laid out the way a road engineer would: straights and
// corners with curvature that ramps in and out (clothoid transitions), then
// resampled every STEP metres. Headings are in degrees, 0 is north (-z),
// positive turns right (clockwise seen from above).

export const STEP = 2;
export const ROAD_HALF = 4.2; // half of the paved width
export const SHOULDER = 1.8; // loose verge beyond the paved edge

// Surfaces, in route order.
export const SURF = { SAND: 0, TARMAC: 1, MUD: 2, GRAVEL: 3, SNOW: 4 };
export const SURF_NAMES = ['sand', 'tarmac', 'mud', 'gravel', 'snow'];

// The hand made route. ['S', len] straight, ['L'|'R', deg, radius] corner,
// ['SEC', name, surface] starts a section, ['JUMP', height, halfLen] puts a
// crest on the next straight, ['BRIDGE', len] a straight bridge,
// ['CP'] a checkpoint arch here, ['WALL', side, len] a stone guard wall.
const ROUTE = [
  ['SEC', 'Desert floor', SURF.SAND],
  ['S', 240],
  ['R', 22, 460],
  ['S', 170],
  ['L', 52, 250],
  ['S', 90],
  ['JUMP', 2.5, 26],
  ['S', 200],
  ['R', 68, 170],
  ['S', 330],
  ['L', 44, 330],
  ['S', 140],
  ['CP'],
  ['SEC', 'Red canyon', SURF.TARMAC],
  ['S', 60],
  ['R', 82, 118],
  ['S', 40],
  ['L', 96, 92],
  ['S', 150],
  ['R', 48, 215],
  ['S', 60],
  ['JUMP', 2.1, 22],
  ['S', 150],
  ['L', 72, 112],
  ['S', 90],
  ['R', 100, 72],
  ['S', 170],
  ['CP'],
  ['SEC', 'Rain forest', SURF.MUD],
  ['S', 60],
  ['L', 52, 150],
  ['R', 58, 140],
  ['L', 40, 150],
  ['S', 120],
  ['L', 118, 52],
  ['S', 120],
  ['BRIDGE', 170],
  ['S', 40],
  ['R', 62, 140],
  ['S', 110],
  ['L', 36, 240],
  ['R', 92, 84],
  ['S', 120],
  ['CP'],
  ['SEC', 'The switchbacks', SURF.GRAVEL],
  ['S', 80],
  ['L', 160, 22],
  ['WALL', 1, 220],
  ['S', 190],
  ['R', 160, 22],
  ['WALL', -1, 220],
  ['S', 190],
  ['L', 160, 23],
  ['WALL', 1, 220],
  ['S', 190],
  ['R', 160, 23],
  ['S', 120],
  ['L', 45, 140],
  ['S', 100],
  ['CP'],
  ['SEC', 'Summit storm', SURF.SNOW],
  ['S', 100],
  ['R', 66, 120],
  ['L', 48, 190],
  ['S', 90],
  ['JUMP', 2.7, 28],
  ['S', 180],
  ['L', 88, 82],
  ['S', 50],
  ['R', 118, 74],
  ['S', 120],
  ['L', 32, 280],
  ['S', 410],
];

// the finish line sits this far before the end of the road, leaving room to stop
export const FINISH_RUNOFF = 210;

export const track = {
  N: 0,
  length: 0,
  X: null, Y: null, Z: null, // centreline
  TX: null, TZ: null, // unit tangent in xz
  K: null, // curvature, 1/m, positive = right
  BANK: null, // cross slope (rise per metre to the right)
  GRADE: null,
  SURFA: null, SURFB: null, SURFT: null, // surface blend
  sections: [], // {name, s0, s1, surf}
  corners: [], // {s0, s1, sApex, dir, deg, radius}
  jumps: [], // {s, h, half}
  bridge: null, // {s0, s1}
  checkpoints: [], // s
  walls: [], // {s0, s1, side}
  grid: null,
  startHeading: 0,
};

export function buildTrack() {
  // 1. Expand the route into a curvature program.
  const prog = []; // {len, k0, k1, tag}
  const sections = [];
  const corners = [];
  const jumps = [];
  const walls = [];
  const cps = [];
  let bridge = null;
  let s = 0;
  let pendingJump = null;
  for (const item of ROUTE) {
    const t = item[0];
    if (t === 'SEC') {
      if (sections.length) sections[sections.length - 1].s1 = s;
      sections.push({ name: item[1], surf: item[2], s0: s, s1: 0 });
    } else if (t === 'S' || t === 'BRIDGE') {
      const len = item[1];
      prog.push({ len, k0: 0, k1: 0 });
      if (t === 'BRIDGE') bridge = { s0: s, s1: s + len };
      if (pendingJump) {
        jumps.push({ s: s + Math.min(len * 0.45, 70), h: pendingJump[1], half: pendingJump[2] });
        pendingJump = null;
      }
      s += len;
    } else if (t === 'JUMP') {
      pendingJump = item;
    } else if (t === 'CP') {
      cps.push(s);
    } else if (t === 'WALL') {
      walls.push({ s0: s - 30, s1: s + item[2], side: item[1] });
    } else if (t === 'L' || t === 'R') {
      const dir = t === 'R' ? 1 : -1;
      const ang = (item[1] * Math.PI) / 180;
      const R = item[2];
      const k = dir / R;
      // transition length: proportional to radius, capped by the corner size
      let lt = Math.min(R * 0.6, 45);
      let hold = ang * R - lt;
      if (hold < 0) { lt = ang * R; hold = 0; }
      const s0 = s;
      prog.push({ len: lt, k0: 0, k1: k });
      if (hold > 0) prog.push({ len: hold, k0: k, k1: k });
      prog.push({ len: lt, k0: k, k1: 0 });
      s += lt * 2 + hold;
      corners.push({ s0, s1: s, sApex: s0 + lt + hold * 0.5, dir, deg: item[1], radius: R });
    }
  }
  sections[sections.length - 1].s1 = s;
  const total = s;

  // 2. Integrate the curvature program at a fine step.
  const N = Math.floor(total / STEP) + 1;
  const X = new Float64Array(N), Z = new Float64Array(N), K = new Float32Array(N);
  const TX = new Float32Array(N), TZ = new Float32Array(N);
  const fine = 0.25;
  let x = 0, z = 0, h = 0; // heading in radians
  let pi = 0, pOff = 0; // program index and offset inside it
  let si = 0;
  let travelled = 0;
  const record = (k) => {
    if (si < N && travelled >= si * STEP - 1e-6) {
      X[si] = x; Z[si] = z; K[si] = k;
      TX[si] = Math.sin(h); TZ[si] = -Math.cos(h);
      si++;
    }
  };
  record(0);
  while (pi < prog.length && si < N) {
    const p = prog[pi];
    const u = p.len > 0 ? pOff / p.len : 0;
    const k = p.k0 + (p.k1 - p.k0) * u;
    // midpoint integration of heading
    const kMid = p.k0 + (p.k1 - p.k0) * Math.min(1, (pOff + fine * 0.5) / p.len);
    const hm = h + kMid * fine * 0.5;
    x += Math.sin(hm) * fine;
    z -= Math.cos(hm) * fine;
    h += kMid * fine;
    pOff += fine;
    travelled += fine;
    record(k);
    if (pOff >= p.len - 1e-9) { pOff -= p.len; pi++; }
  }
  while (si < N) { // pad any rounding leftovers
    x += Math.sin(h) * STEP; z -= Math.cos(h) * STEP; travelled += STEP;
    X[si] = x; Z[si] = z; K[si] = 0; TX[si] = Math.sin(h); TZ[si] = -Math.cos(h); si++;
  }

  // 3. Surface blend per sample.
  const SURFA = new Uint8Array(N), SURFB = new Uint8Array(N), SURFT = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const ss = i * STEP;
    let sec = 0;
    while (sec < sections.length - 1 && ss >= sections[sec + 1].s0) sec++;
    const cur = sections[sec];
    SURFA[i] = cur.surf; SURFB[i] = cur.surf; SURFT[i] = 0;
    const blend = 50;
    if (sec + 1 < sections.length) {
      const nxt = sections[sec + 1];
      const into = ss - (nxt.s0 - blend);
      if (into > 0) { SURFB[i] = nxt.surf; SURFT[i] = Math.min(1, into / (blend * 2)) * 0.5; }
    }
    if (sec > 0) {
      const prev = sections[sec - 1];
      const since = ss - cur.s0;
      if (since < blend) { SURFA[i] = prev.surf; SURFB[i] = cur.surf; SURFT[i] = 0.5 + since / (blend * 2); }
    }
  }

  Object.assign(track, {
    N, length: (N - 1) * STEP, X, Z, K, TX, TZ, SURFA, SURFB, SURFT,
    Y: new Float32Array(N), BANK: new Float32Array(N), GRADE: new Float32Array(N),
    sections, corners, jumps, bridge, checkpoints: cps, walls,
  });
  return track;
}

// ---- queries -------------------------------------------------------------

// Local search from a hint index: returns s (metres along the road) and
// d (signed lateral metres, positive to the right). Writes into out.
export function locate(x, z, hint, out) {
  const N = track.N, X = track.X, Z = track.Z;
  let i = hint | 0;
  if (i < 0) i = 0; else if (i > N - 1) i = N - 1;
  let dx = X[i] - x, dz = Z[i] - z;
  let best = dx * dx + dz * dz;
  // walk downhill in distance; coarse strides first
  for (let stride = 16; stride >= 1; stride >>= 1) {
    let moved = true;
    let guard = 0;
    while (moved && guard++ < 400) {
      moved = false;
      const a = i + stride, b = i - stride;
      if (a < N) {
        dx = X[a] - x; dz = Z[a] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; i = a; moved = true; continue; }
      }
      if (b >= 0) {
        dx = X[b] - x; dz = Z[b] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; i = b; moved = true; }
      }
    }
  }
  // project onto the segment ahead or behind
  let j = i;
  const tx = track.TX[i], tz = track.TZ[i];
  const along = (x - X[i]) * tx + (z - Z[i]) * tz;
  if (along < 0 && i > 0) j = i - 1;
  if (j >= N - 1) j = N - 2;
  const sx = X[j + 1] - X[j], sz = Z[j + 1] - Z[j];
  const L2 = sx * sx + sz * sz;
  let t = ((x - X[j]) * sx + (z - Z[j]) * sz) / L2;
  if (t < 0) t = j === 0 ? t : 0;
  if (t > 1) t = j === N - 2 ? t : 1;
  const px = X[j] + sx * t, pz = Z[j] + sz * t;
  const L = Math.sqrt(L2);
  // right vector is (-tz, tx) for the tangent (sx, sz)/L
  out.s = (j + t) * STEP;
  out.d = (x - px) * (-sz / L) + (z - pz) * (sx / L);
  out.idx = j;
  out.t = t;
  return out;
}

// Interpolate track arrays at a distance s (clamped).
export function sampleIndex(s) {
  let f = s / STEP;
  if (f < 0) f = 0;
  if (f > track.N - 1.0001) f = track.N - 1.0001;
  return f;
}
export function lerpArr(arr, s) {
  const f = sampleIndex(s);
  const i = f | 0;
  const t = f - i;
  return arr[i] + (arr[i + 1] - arr[i]) * t;
}

// Position on the road at s with lateral offset d. Writes {x,y,z} to out.
export function pointAt(s, d, out) {
  const f = sampleIndex(s);
  const i = f | 0, t = f - i;
  const x = track.X[i] + (track.X[i + 1] - track.X[i]) * t;
  const z = track.Z[i] + (track.Z[i + 1] - track.Z[i]) * t;
  const y = track.Y[i] + (track.Y[i + 1] - track.Y[i]) * t;
  const tx = track.TX[i] + (track.TX[i + 1] - track.TX[i]) * t;
  const tz = track.TZ[i] + (track.TZ[i + 1] - track.TZ[i]) * t;
  const l = Math.hypot(tx, tz) || 1;
  const rx = -tz / l, rz = tx / l;
  const bank = track.BANK[i] + (track.BANK[i + 1] - track.BANK[i]) * t;
  out.x = x + rx * d;
  out.z = z + rz * d;
  out.y = y + bank * d;
  out.tx = tx / l; out.tz = tz / l;
  return out;
}

// Spatial grid of nearest sample index, for far queries (terrain building).
export function buildGrid(cell = 16, radius = 280) {
  let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
  for (let i = 0; i < track.N; i++) {
    minx = Math.min(minx, track.X[i]); maxx = Math.max(maxx, track.X[i]);
    minz = Math.min(minz, track.Z[i]); maxz = Math.max(maxz, track.Z[i]);
  }
  minx -= radius; minz -= radius; maxx += radius; maxz += radius;
  const W = Math.ceil((maxx - minx) / cell) + 1;
  const H = Math.ceil((maxz - minz) / cell) + 1;
  const idx = new Int32Array(W * H).fill(-1);
  const dist = new Float32Array(W * H).fill(1e9);
  const r = Math.ceil(radius / cell);
  for (let i = 0; i < track.N; i += 2) {
    const cx = Math.round((track.X[i] - minx) / cell);
    const cz = Math.round((track.Z[i] - minz) / cell);
    for (let gz = Math.max(0, cz - r); gz <= Math.min(H - 1, cz + r); gz++) {
      const wz = minz + gz * cell - track.Z[i];
      for (let gx = Math.max(0, cx - r); gx <= Math.min(W - 1, cx + r); gx++) {
        const wx = minx + gx * cell - track.X[i];
        const d2 = wx * wx + wz * wz;
        const k = gz * W + gx;
        if (d2 < dist[k]) { dist[k] = d2; idx[k] = i; }
      }
    }
  }
  track.grid = { minx, minz, cell, W, H, idx, dist, radius };
  return track.grid;
}

// Nearest road point from anywhere. Returns false if farther than the grid radius.
export function nearestRoad(x, z, out) {
  const g = track.grid;
  const gx = Math.round((x - g.minx) / g.cell);
  const gz = Math.round((z - g.minz) / g.cell);
  if (gx < 0 || gz < 0 || gx >= g.W || gz >= g.H) return false;
  const i = g.idx[gz * g.W + gx];
  if (i < 0) return false;
  locate(x, z, i, out);
  return true;
}
