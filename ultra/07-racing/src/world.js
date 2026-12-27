// The land. One height function, used by the physics, the terrain meshes and
// the distant backdrop alike, so what you see is what you drive on.
import { track, buildTrack, buildGrid, nearestRoad, locate, lerpArr, STEP, ROAD_HALF, SHOULDER, SURF } from './track.js';
import { clamp, smoothstep, lerp, noise2, fbm2, ridged2, hash2 } from './util.js';

// Hand shaped elevation of the road: [s, metres].
const ELEV = [
  [0, 2], [500, 3], [1100, 7], [1700, 5], [2209, 15], [2700, 44], [3300, 88], [3921, 128],
  [4350, 170], [4700, 205], [5300, 262], [5889, 312], [6550, 410], [7220, 508], [7800, 568],
  [8400, 618], [9100, 646],
];

export const world = {
  baseGrid: null, // coarse smoothed elevation field spread out from the road
  distGrid: null, // coarse distance to the road
  river: null,
  peak: { x: 0, z: 0 },
  finish: { x: 0, y: 0, z: 0 },
  ready: false,
};

function elevKey(s) {
  // monotone cubic (Fritsch-Carlson lite): smooth and never overshoots
  let i = 0;
  while (i < ELEV.length - 2 && s > ELEV[i + 1][0]) i++;
  const [s0, e0] = ELEV[i], [s1, e1] = ELEV[i + 1];
  const t = clamp((s - s0) / (s1 - s0), 0, 1);
  const slope = (j) => {
    const a = ELEV[Math.max(0, j - 1)], b = ELEV[Math.min(ELEV.length - 1, j + 1)];
    return (b[1] - a[1]) / (b[0] - a[0] || 1);
  };
  const m0 = slope(i) * (s1 - s0), m1 = slope(i + 1) * (s1 - s0);
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * e0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * e1 + (t3 - t2) * m1;
}

function jumpShape(u) {
  if (u <= -1 || u >= 1) return 0;
  const a = 1 - u * u;
  return u < 0 ? a * a : a * a * a; // gentler run up, quicker fall away
}

export function buildWorld() {
  buildTrack();
  buildGrid(16, 280);
  const N = track.N;
  const Y = track.Y;
  // 1. road elevation
  for (let i = 0; i < N; i++) {
    const s = i * STEP;
    let e = elevKey(s);
    // rolling undulation so even straights have crests
    const roll = s < 2200 ? 2.2 : s < 3900 ? 1.2 : s < 5900 ? 1.8 : s < 7200 ? 0.3 : 1.4;
    e += roll * Math.sin(s / 140) * Math.sin(s / 61 + 1.3);
    for (const j of track.jumps) e += j.h * jumpShape((s - j.s) / j.half);
    Y[i] = e;
  }
  // bridge: straight deck with a little camber between the two ends
  const br = track.bridge;
  if (br) {
    const i0 = Math.round(br.s0 / STEP) - 15, i1 = Math.round(br.s1 / STEP) + 15;
    const e0 = Y[i0], e1 = Y[i1];
    for (let i = i0; i <= i1; i++) {
      const t = (i - i0) / (i1 - i0);
      Y[i] = lerp(e0, e1, t) + Math.sin(t * Math.PI) * 1.2;
    }
  }
  // 2. bank from smoothed curvature, grade
  const Ks = new Float32Array(N);
  const win = 12;
  for (let i = 0; i < N; i++) {
    let a = 0, n = 0;
    for (let k = -win; k <= win; k++) {
      const j = clamp(i + k, 0, N - 1);
      a += track.K[j]; n++;
    }
    Ks[i] = a / n;
  }
  for (let i = 0; i < N; i++) {
    track.BANK[i] = -clamp(Ks[i] * 7, -0.065, 0.065);
    const a = Math.max(0, i - 2), b = Math.min(N - 1, i + 2);
    track.GRADE[i] = (Y[b] - Y[a]) / ((b - a) * STEP);
  }
  track.KS = Ks;

  // 3. coarse base field: road elevation spread out over the land
  const cell = 80, ext = 3400;
  let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
  for (let i = 0; i < N; i++) {
    minx = Math.min(minx, track.X[i]); maxx = Math.max(maxx, track.X[i]);
    minz = Math.min(minz, track.Z[i]); maxz = Math.max(maxz, track.Z[i]);
  }
  minx -= ext; minz -= ext; maxx += ext; maxz += ext;
  const W = Math.ceil((maxx - minx) / cell) + 1, H = Math.ceil((maxz - minz) / cell) + 1;
  const base = new Float32Array(W * H), dist = new Float32Array(W * H);
  const stride = 16;
  for (let gz = 0; gz < H; gz++) {
    for (let gx = 0; gx < W; gx++) {
      const x = minx + gx * cell, z = minz + gz * cell;
      let dmin2 = Infinity;
      for (let i = 0; i < N; i += stride) {
        const dx = track.X[i] - x, dz = track.Z[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < dmin2) dmin2 = d2;
      }
      let ws = 0, es = 0;
      const dmin = Math.sqrt(dmin2);
      const sg = 1 / (170 + 0.7 * dmin);
      for (let i = 0; i < N; i += stride) {
        const dx = track.X[i] - x, dz = track.Z[i] - z;
        const q = (Math.sqrt(dx * dx + dz * dz) - dmin) * sg;
        const w = Math.exp(-q * q);
        if (w > 1e-4) { ws += w; es += w * Y[i]; }
      }
      base[gz * W + gx] = es / ws;
      dist[gz * W + gx] = Math.sqrt(dmin2);
    }
  }
  world.baseGrid = { minx, minz, cell, W, H, data: base };
  world.distGrid = { minx, minz, cell, W, H, data: dist };

  // 4. the river crosses under the bridge, running down the mountain
  if (br) {
    const sm = (br.s0 + br.s1) / 2;
    const im = Math.round(sm / STEP);
    world.river = { x0: track.X[im], z0: track.Z[im], bed: Y[im] - 44 };
  }
  // 5. the mountain itself, north west of the finish
  const fi = N - 1;
  world.finish = { x: track.X[fi], y: Y[fi], z: track.Z[fi] };
  world.peak = { x: track.X[fi] - 900, z: track.Z[fi] - 1300 };
  world.ready = true;
  return world;
}

// Catmull-Rom bicubic sample of a coarse grid.
function cr(p0, p1, p2, p3, t) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
function gridBicubic(g, x, z) {
  let fx = (x - g.minx) / g.cell, fz = (z - g.minz) / g.cell;
  fx = clamp(fx, 1, g.W - 3); fz = clamp(fz, 1, g.H - 3);
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
  const d = g.data, W = g.W;
  let r0, r1, r2, r3;
  let k = (iz - 1) * W + ix - 1;
  r0 = cr(d[k], d[k + 1], d[k + 2], d[k + 3], tx); k += W;
  r1 = cr(d[k], d[k + 1], d[k + 2], d[k + 3], tx); k += W;
  r2 = cr(d[k], d[k + 1], d[k + 2], d[k + 3], tx); k += W;
  r3 = cr(d[k], d[k + 1], d[k + 2], d[k + 3], tx);
  return cr(r0, r1, r2, r3, tz);
}
function gridBilinear(g, x, z) {
  let fx = (x - g.minx) / g.cell, fz = (z - g.minz) / g.cell;
  fx = clamp(fx, 0, g.W - 1.001); fz = clamp(fz, 0, g.H - 1.001);
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
  const d = g.data, W = g.W, k = iz * W + ix;
  const a = d[k] + (d[k + 1] - d[k]) * tx;
  const b = d[k + W] + (d[k + W + 1] - d[k + W]) * tx;
  return a + (b - a) * tz;
}

export function baseHeight(x, z) { return gridBicubic(world.baseGrid, x, z); }
export function roadDistCoarse(x, z) { return gridBilinear(world.distGrid, x, z); }

// Progress-like biome coordinate from the base elevation: 0 desert, 1 canyon,
// 2 forest, 3 high gravel, 4 snow. Smooth.
export function biomeCoord(b) {
  if (b < 15) return 0;
  if (b < 128) return (b - 15) / 113;
  if (b < 312) return 1 + (b - 128) / 184;
  if (b < 508) return 2 + (b - 312) / 196;
  return Math.min(4, 3 + (b - 508) / 60);
}

const terrace = (h, step) => {
  const t = h / step;
  const f = t - Math.floor(t);
  return step * (Math.floor(t) + smoothstep(0.62, 0.98, f));
};

export const riverX = (z, r) => r.x0 + 70 * Math.sin((z - r.z0) / 210) + 30 * (Math.sin((z - r.z0) / 77 + 1.0) - Math.sin(1.0));
export const riverBed = (z, r) => r.bed + (r.z0 - z) * 0.045;

// Height of the land without the road blend. near = {s, d} or null.
const _near = { s: 0, d: 0, idx: 0, t: 0 };
// fbm whose octaves fade where the slope already built is steep (value noise with derivatives by
// finite differences): eroded mountains with gullies down the flanks
export function erodedFbm(x, y, oct) {
  let h = 0, a = 1, f = 1, dx = 0, dy = 0, n = 0;
  const e = 0.002;
  for (let o = 0; o < oct; o++) {
    const px = x * f, py = y * f;
    const v = noise2(px, py);
    dx += (noise2(px + e, py) - v) / e * 0.35;
    dy += (noise2(px, py + e) - v) / e * 0.35;
    h += a * v / (1 + dx * dx + dy * dy);
    n += a;
    a *= 0.5; f *= 2.05;
  }
  return h / n * 1.6;
}

export function terrainHeight(x, z, b, dRoad) {
  const bc = biomeCoord(b);
  // side relief: the land rises away from the road corridor
  const side = smoothstep(90, 900, dRoad);
  const desertW = 1 - smoothstep(0.2, 0.9, bc);
  const canyonW = smoothstep(0.2, 0.9, bc) * (1 - smoothstep(1.4, 2.0, bc));
  const highW = smoothstep(1.4, 2.4, bc);
  let h = b;
  const rid = ridged2(x * 0.0011 + 3.1, z * 0.0011 - 1.7, 4);
  const mesa = terrace((0.5 + 0.5 * fbm2(x * 0.0016, z * 0.0016, 3)) * 110, 26);
  h += side * (desertW * mesa * 0.8 + canyonW * terrace(40 + rid * 120, 22) + highW * (60 + rid * 330));
  // far ranges ring the whole map: warped ridges grouped into massifs with passes between,
  // so the skyline reads as a real range and not a row of equal teeth
  const far = smoothstep(1400, 3200, dRoad);
  if (far > 0) {
    const wx = x + 520 * noise2(x * 0.0006 + 7.3, z * 0.0006 - 2.1), wz = z + 520 * noise2(x * 0.0006 - 4.4, z * 0.0006 + 9.7);
    // long crests from low ridged noise, then eroded detail: each finer octave is damped where the
    // slopes built so far are steep, so the flanks fall in smooth gullies and spurs and the peaks are
    // massifs, not lone needles
    const ridF = ridged2(wx * 0.00052 + 3.1, wz * 0.00052 - 1.7, 3);
    const ero = erodedFbm(wx * 0.0012 + 5.3, wz * 0.0012 - 2.9, 6);
    const mass = smoothstep(-0.35, 0.55, fbm2(x * 0.00032 + 1.9, z * 0.00032 - 6.2, 3));
    const crest = ridF * (0.55 + 0.45 * ridF);
    h += far * (90 + mass * (170 + 470 * crest + 210 * ero * (0.4 + 0.6 * crest)) + 90 * crest);
  }
  // the mountain
  const pdx = x - world.peak.x, pdz = z - world.peak.z;
  const pr = Math.sqrt(pdx * pdx + pdz * pdz);
  h += 980 * Math.exp(-(pr * pr) / (2 * 820 * 820)) * (0.75 + 0.35 * rid) * smoothstep(30, 520, dRoad);
  // detail by biome
  const dune = (1 - Math.abs(Math.sin(x * 0.021 + z * 0.006 + noise2(x * 0.004, z * 0.004) * 2.2))) ;
  h += desertW * (dune * dune * 3.2 + fbm2(x * 0.012, z * 0.012, 3) * 2.2);
  h += canyonW * fbm2(x * 0.02, z * 0.02, 4) * 4.0;
  h += (1 - desertW - canyonW) * fbm2(x * 0.009, z * 0.009, 4) * 7.0;
  // river gorge
  const r = world.river;
  if (r) {
    const dz = Math.abs(z - r.z0);
    if (dz < 2600) {
      const dx = Math.abs(x - riverX(z, r));
      if (dx < 140) {
        const bed = riverBed(z, r); // falls toward the desert (south is +z)
        const depthW = 1 - smoothstep(8, 95, dx);
        const carved = lerp(h, bed + dx * 0.25, depthW * depthW * (3 - 2 * depthW));
        h = Math.min(h, carved);
      }
    }
  }
  return h;
}

export function canyonWalls(s, ad) {
  // only in the red canyon: stepped rock walls that follow the road
  if (s < 2150 || s > 3980) return 0;
  const w = smoothstep(2150, 2350, s) * (1 - smoothstep(3800, 3980, s));
  const rise = smoothstep(14, 42, ad) * (1 - smoothstep(150, 270, ad));
  // soft steps: the land grid is 2 m, and a sheer riser between two of its rows drew saw teeth along the wall
  const t = (rise * (38 + 26 * Math.sin(s * 0.013))) / 9.5;
  return w * 9.5 * (Math.floor(t) + smoothstep(0.3, 0.97, t - Math.floor(t)));
}

export function blendWidth(s) {
  if (s > 5850 && s < 7250) return 7;
  return 10;
}

// Road surface height at (s, d) including bank and the shoulder fall off.
export function roadSurface(s, d) {
  const y = lerpArr(track.Y, s);
  const bank = lerpArr(track.BANK, s);
  const ad = Math.abs(d);
  let h = y + bank * Math.min(ad, ROAD_HALF) * Math.sign(d);
  if (ad > ROAD_HALF) h -= (ad - ROAD_HALF) * 0.06;
  return h;
}

export function bridgeMask(s) {
  const br = track.bridge;
  if (!br) return 0;
  return smoothstep(br.s0 - 4, br.s0 + 14, s) * (1 - smoothstep(br.s1 - 14, br.s1 + 4, s));
}

// Land and road together, once the nearest road point (s, d) is known.
// Embankments are limited to a sane slope so the road never sits at the foot
// of a sheer wall (the canyon gets steeper ones on purpose).
function compose(x, z, s, d, wOut) {
  const b = baseHeight(x, z);
  const dc = roadDistCoarse(x, z);
  let T = terrainHeight(x, z, b, dc);
  const ad = Math.abs(d);
  const cw = canyonWalls(s, ad);
  T += cw;
  if (s < -60 || s > track.length + 60) { if (wOut) wOut.roadW = 0; return T; }
  const inner = ROAD_HALF + SHOULDER;
  const rh = roadSurface(s, d);
  const bm = bridgeMask(s);
  const k = cw > 0.5 ? 2.6 : 1.05;
  const lim = 0.4 + k * Math.max(0, ad - inner);
  const lo = rh - lim * (1 + 2.5 * bm * bm * 40), hi = rh + lim;
  if (T < lo) T = lo; else if (T > hi) T = hi;
  const w = 1 - smoothstep(inner, inner + blendWidth(s), ad);
  const ww = w * (1 - bm);
  const h = ww > 0 ? lerp(T, rh - (ad < inner ? 0.12 : 0), ww) : T;
  if (wOut) wOut.roadW = ww;
  return h;
}

// The full height function. Optional out receives s, d and road weight.
export function heightAt(x, z, out) {
  const dc = roadDistCoarse(x, z);
  if (dc < 300 && nearestRoad(x, z, _near)) {
    if (out) { out.s = _near.s; out.d = _near.d; }
    return compose(x, z, _near.s, _near.d, out);
  }
  if (out) { out.s = -1; out.d = 1e9; out.roadW = 0; }
  return terrainHeight(x, z, baseHeight(x, z), dc);
}

// ---- physics queries -----------------------------------------------------

// Grip and rolling drag per surface. Off road uses the land under the wheel.
export const SURF_MU = [0.86, 1.16, 0.77, 0.93, 0.64];
export const SURF_DRAG = [0.05, 0.012, 0.045, 0.025, 0.035];
export const BRIDGE_HALF = 5.0;

// Height with a known nearest road point (s, d); avoids a second search.
export function heightNear(x, z, s, d) { return compose(x, z, s, d, null); }

const _q = { s: 0, d: 0, idx: 0, t: 0 };
// Ground under a point: height, normal, grip. hint is a track sample index.
export function groundAt(x, z, hint, out) {
  if (world.flat) {
    out.h = 0; out.nx = 0; out.ny = 1; out.nz = 0; out.mu = world.flat; out.drag = 0.02;
    out.surf = 1; out.road = true; out.shoulder = false; out.s = 0; out.d = 0; out.idx = 0;
    return out;
  }
  locate(x, z, hint, _q);
  const s = _q.s, d = _q.d, ad = Math.abs(d);
  out.s = s; out.d = d; out.idx = _q.idx;
  const inner = ROAD_HALF + SHOULDER;
  const onBridge = bridgeMask(s) > 0.5;
  if (ad <= inner && s > -40 && s < track.length + 40 && (!onBridge || ad < BRIDGE_HALF)) {
    // on the road: exact analytic surface
    const f = Math.max(0, Math.min(track.N - 1.001, s / STEP));
    const i = f | 0, t = f - i;
    const tx = track.TX[i], tz = track.TZ[i];
    const grade = track.GRADE[i] + (track.GRADE[i + 1] - track.GRADE[i]) * t;
    let bank = track.BANK[i] + (track.BANK[i + 1] - track.BANK[i]) * t;
    if (ad > ROAD_HALF) bank = d > 0 ? -0.06 : 0.06;
    out.h = onBridge ? lerpArr(track.Y, s) : roadSurface(s, d);
    // normal = right x tangent
    const rx = -tz, ry = bank, rz = tx;
    const ux = tx, uy = grade, uz = tz;
    let nx = ry * uz - rz * uy, ny = rz * ux - rx * uz, nz = rx * uy - ry * ux;
    const l = Math.hypot(nx, ny, nz);
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    out.nx = nx / l; out.ny = ny / l; out.nz = nz / l;
    const sa = track.SURFA[i], sb = track.SURFB[i], st = track.SURFT[i];
    out.surf = st < 0.5 ? sa : sb;
    out.mu = SURF_MU[sa] + (SURF_MU[sb] - SURF_MU[sa]) * st;
    out.drag = SURF_DRAG[sa] + (SURF_DRAG[sb] - SURF_DRAG[sa]) * st;
    out.road = true;
    if (ad > ROAD_HALF) { out.mu *= 0.93; out.drag *= 1.4; out.road = false; out.shoulder = true; } else out.shoulder = false;
    if (onBridge) { out.mu = 1.0; out.drag = 0.014; out.surf = SURF.TARMAC; }
    return out;
  }
  // off road
  const e = 0.7;
  const h = heightNear(x, z, s, d);
  const hx1 = heightNear(x + e, z, s, d), hx0 = heightNear(x - e, z, s, d);
  const hz1 = heightNear(x, z + e, s, d), hz0 = heightNear(x, z - e, s, d);
  let nx = -(hx1 - hx0) / (2 * e), nz = -(hz1 - hz0) / (2 * e), ny = 1;
  const l = Math.hypot(nx, ny, nz);
  out.nx = nx / l; out.ny = ny / l; out.nz = nz / l;
  out.h = h;
  const bc = biomeCoord(baseHeight(x, z));
  // sand, rock, forest floor, scree, snow
  const muOff = bc < 0.6 ? 0.68 : bc < 1.5 ? 0.78 : bc < 2.6 ? 0.68 : bc < 3.4 ? 0.72 : 0.52;
  out.mu = muOff;
  out.drag = bc < 0.6 ? 0.11 : 0.08;
  out.surf = bc < 0.6 ? SURF.SAND : bc < 1.5 ? SURF.GRAVEL : bc < 2.6 ? SURF.MUD : bc < 3.4 ? SURF.GRAVEL : SURF.SNOW;
  out.road = false; out.shoulder = false;
  return out;
}

// Cheap height only, for body contact points.
export function groundHeightFast(x, z, hint, out) {
  if (world.flat) return 0;
  locate(x, z, hint, _q);
  const ad = Math.abs(_q.d);
  const onBridge = bridgeMask(_q.s) > 0.5;
  if (ad <= ROAD_HALF + SHOULDER && (!onBridge || ad < BRIDGE_HALF)) {
    return onBridge ? lerpArr(track.Y, _q.s) : roadSurface(_q.s, _q.d);
  }
  return heightNear(x, z, _q.s, _q.d);
}

// ---- trees and rocks: a deterministic field the physics and the art share ----
// Each 9 m cell may hold one obstacle. Returns false or writes {x, z, r, kind, scale}.
export const PROP_CELL = 9;
export function propInCell(cx, cz, out) {
  const h0 = hash2(cx, cz);
  const x = (cx + 0.15 + 0.7 * hash2(cx + 7, cz - 3)) * PROP_CELL;
  const z = (cz + 0.15 + 0.7 * hash2(cx - 5, cz + 11)) * PROP_CELL;
  const b = baseHeight(x, z);
  let bc = biomeCoord(b);
  // past the canyon the low valley is rain forest too: pines, not desert rocks
  if (bc < 1.5 && nearestRoad(x, z, _q) && _q.s > 3950 && hash2(cx + 13, cz - 7) < smoothstep(3950, 4300, _q.s)) bc = 1.6;
  // density by biome
  let dens, kind;
  if (bc < 0.7) { dens = 0.06; kind = h0 < 0.03 ? 1 : 3; } // cactus or rock
  else if (bc < 1.5) { dens = 0.05; kind = 3; } // canyon rocks
  else if (bc < 2.75) { dens = 0.62; kind = 0; } // forest pine
  else if (bc < 3.5) { dens = 0.4; kind = 0; }
  else { dens = 0.28; kind = 0; }
  const patch = 0.55 + 0.6 * noise2(x * 0.004, z * 0.004);
  if (kind === 0) dens *= Math.max(0, patch);
  if (h0 > dens) return false;
  if (kind === 1 && bc > 0.7) return false;
  if (kind === 1) {
    // a saguaro never stands on a cliff face
    const gx = heightAt(x + 1.5, z) - heightAt(x - 1.5, z), gz = heightAt(x, z + 1.5) - heightAt(x, z - 1.5);
    if (Math.hypot(gx, gz) / 3 > 0.45) return false;
  }
  if (!nearestRoad(x, z, _q)) { out.d = 1e9; } else out.d = _q.d;
  const ad = Math.abs(out.d);
  const clear = kind === 0 ? 9.5 : 8.5;
  if (ad < clear + hash2(cx, cz + 99) * 4) return false;
  if (track.bridge && _q.s > track.bridge.s0 - 30 && _q.s < track.bridge.s1 + 30 && ad < 40) return false;
  if (_q.s < 120 && ad < 40) return false; // start area kept clear
  out.x = x; out.z = z; out.kind = kind;
  out.scale = 0.7 + 0.6 * hash2(cx + 3, cz + 17);
  out.r = kind === 0 ? 0.45 * out.scale : kind === 1 ? 0.35 : 1.1 * out.scale;
  out.rot = hash2(cx + 1, cz + 2) * Math.PI * 2;
  out.bc = bc;
  return true;
}
