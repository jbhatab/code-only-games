// Builds the hotel from the floor plan: a 0.25 m grid for collision and sound, and merged
// meshes for floors, walls, ceilings, mouldings, door and window reveals.
import * as THREE from 'three';
import { HOLES, SAGS, sagAt } from './decay.js';
import { CELL, SIZE_X, SIZE_Z, ROOMS, DOORS, WINDOWS, PROPS, PUDDLES, GLASS } from './layout.js';

export const GW = Math.round(SIZE_X / CELL);
export const GH = Math.round(SIZE_Z / CELL);
const N = GW * GH;

// kind: 0 solid wall, 1 room floor, 2 door opening, 3 window (solid with a hole)
export const kind = new Uint8Array(N);
export const roomOf = new Int8Array(N).fill(-1);
export const doorOf = new Int8Array(N).fill(-1);
export const winOf = new Int8Array(N).fill(-1);
export const propBlock = new Uint8Array(N);
export const openness = new Float32Array(N);
export const roomIndex = {};
ROOMS.forEach((r, i) => { roomIndex[r.id] = i; });

export const ci = (x) => Math.floor(x / CELL);
export const idx = (i, j) => j * GW + i;
export const inGrid = (i, j) => i >= 0 && j >= 0 && i < GW && j < GH;

export const doors = [];
export const windows = [];

function rasterRooms() {
  ROOMS.forEach((r, k) => {
    const [x0, z0, x1, z1] = r.r;
    for (let j = Math.round(z0 / CELL); j < Math.round(z1 / CELL); j++)
      for (let i = Math.round(x0 / CELL); i < Math.round(x1 / CELL); i++) {
        kind[idx(i, j)] = 1; roomOf[idx(i, j)] = k;
      }
    r.index = k;
    r.cx = (x0 + x1) / 2; r.cz = (z0 + z1) / 2;
    r.windows = [];
    r.doors = [];
  });
}

function carveDoors() {
  DOORS.forEach((d, k) => {
    const half = d.w / 2;
    const cells = [];
    let rooms = [-1, -1];
    if (d.dir === 'x') {
      const i = ci(d.at[0]);
      for (let j = Math.round((d.at[1] - half) / CELL); j < Math.round((d.at[1] + half) / CELL); j++) {
        cells.push([i, j]);
      }
      const j0 = ci(d.at[1]);
      rooms = [roomOf[idx(i - 1, j0)], inGrid(i + 1, j0) ? roomOf[idx(i + 1, j0)] : -1];
    } else {
      const j = ci(d.at[1]);
      for (let i = Math.round((d.at[0] - half) / CELL); i < Math.round((d.at[0] + half) / CELL); i++) {
        cells.push([i, j]);
      }
      const i0 = ci(d.at[0]);
      rooms = [j > 0 ? roomOf[idx(i0, j - 1)] : -1, roomOf[idx(i0, j + 1)]];
    }
    for (const [i, j] of cells) { kind[idx(i, j)] = 2; doorOf[idx(i, j)] = k; }
    const h = d.h || (d.type === 'double' ? 2.7 : 2.3);
    const door = {
      id: d.id, index: k, def: d, cells, rooms, h, w: d.w, dir: d.dir, type: d.type,
      x: d.at[0], z: d.at[1],
      lock: d.lock, bar: d.bar ? roomIndex[d.bar] : -1,
      open: d.type === 'arch' ? 1 : 0, target: d.type === 'arch' ? 1 : 0, speed: 1,
      locked: !!d.lock, hunterBusy: 0,
    };
    doors.push(door);
    for (const r of rooms) if (r >= 0) ROOMS[r].doors.push(k);
  });
}

function markWindows() {
  WINDOWS.forEach((w, k) => {
    const r = ROOMS[roomIndex[w.room]];
    const [x0, z0, x1, z1] = r.r;
    const cells = [];
    let plane, axis, inward;
    if (w.wall === 'n' || w.wall === 's') {
      const j = w.wall === 'n' ? Math.round(z0 / CELL) - 1 : Math.round(z1 / CELL);
      for (let i = Math.round(w.from / CELL); i < Math.round(w.to / CELL); i++) cells.push([i, j]);
      plane = w.wall === 'n' ? z0 : z1; axis = 2; inward = w.wall === 'n' ? 1 : -1;
    } else {
      const i = w.wall === 'w' ? Math.round(x0 / CELL) - 1 : Math.round(x1 / CELL);
      for (let j = Math.round(w.from / CELL); j < Math.round(w.to / CELL); j++) cells.push([i, j]);
      plane = w.wall === 'w' ? x0 : x1; axis = 0; inward = w.wall === 'w' ? 1 : -1;
    }
    for (const [i, j] of cells) { kind[idx(i, j)] = 3; winOf[idx(i, j)] = k; }
    const win = { ...w, index: k, room: r.index, cells, plane, axis, inward,
      mid: (w.from + w.to) / 2, width: w.to - w.from };
    windows.push(win);
    r.windows.push(k);
  });
}

// Prop footprints block movement. Rotated rectangles are rasterised.
export function rasterProps() {
  for (const p of PROPS) {
    if (!p.col) continue;
    const s = p.s || 1;
    const w = p.col[0] * s, d = p.col[1] * s;
    const a = (p.r || 0) * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const ext = Math.hypot(w, d) / 2 + CELL;
    for (let j = ci(p.p[1] - ext); j <= ci(p.p[1] + ext); j++)
      for (let i = ci(p.p[0] - ext); i <= ci(p.p[0] + ext); i++) {
        if (!inGrid(i, j)) continue;
        const cx = (i + 0.5) * CELL - p.p[0], cz = (j + 0.5) * CELL - p.p[1];
        // world to local: inverse rotation about y. local x axis = (cos a, -sin a) in xz
        const lx = cx * ca - cz * sa;
        const lz = cx * sa + cz * ca;
        if (Math.abs(lx) <= w / 2 + 0.02 && Math.abs(lz) <= d / 2 + 0.02 && kind[idx(i, j)] === 1) propBlock[idx(i, j)] = 1;
      }
  }
}

function computeOpenness() {
  const free = new Float32Array(N);
  for (let n = 0; n < N; n++) free[n] = (kind[n] === 1 || kind[n] === 2) ? (propBlock[n] ? 0.45 : 1) : 0;
  const tmp = new Float32Array(N);
  const R = 3;
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    let s = 0;
    for (let k = -R; k <= R; k++) { const ii = i + k; s += (ii >= 0 && ii < GW) ? free[idx(ii, j)] : 0; }
    tmp[idx(i, j)] = s / (2 * R + 1);
  }
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    let s = 0;
    for (let k = -R; k <= R; k++) { const jj = j + k; s += (jj >= 0 && jj < GH) ? tmp[idx(i, jj)] : 0; }
    openness[idx(i, j)] = s / (2 * R + 1);
  }
}

export function opennessAt(x, z) {
  const fx = x / CELL - 0.5, fz = z / CELL - 0.5;
  const i = Math.floor(fx), j = Math.floor(fz);
  const tx = fx - i, tz = fz - j;
  const g = (a, b) => inGrid(a, b) ? openness[idx(a, b)] : 0;
  return (g(i, j) * (1 - tx) + g(i + 1, j) * tx) * (1 - tz) + (g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx) * tz;
}

export function roomAt(x, z) {
  const i = ci(x), j = ci(z);
  if (!inGrid(i, j)) return -1;
  const n = idx(i, j);
  if (roomOf[n] >= 0) return roomOf[n];
  if (doorOf[n] >= 0) { const d = doors[doorOf[n]]; return d.rooms[0] >= 0 ? d.rooms[0] : d.rooms[1]; }
  return -1;
}

// Which side of a door a point is on: returns the room index on that side.
export function doorSide(d, x, z) {
  const s = d.dir === 'x' ? x - d.x : z - d.z;
  return s < 0 ? d.rooms[0] : d.rooms[1];
}

export function skyAt(x, z, room) {
  if (room < 0) return 0;
  const r = ROOMS[room];
  if (!r.windows.length) return 0;
  let best = 0;
  for (const wi of r.windows) {
    const w = windows[wi];
    let along, dist;
    if (w.axis === 2) { along = Math.max(w.from, Math.min(w.to, x)); dist = Math.hypot(x - along, z - w.plane); }
    else { along = Math.max(w.from, Math.min(w.to, z)); dist = Math.hypot(z - along, x - w.plane); }
    const size = Math.min(2.2, (w.top - w.sill) * w.width * 0.35);
    best = Math.max(best, size / (1 + dist * dist * 0.05));
  }
  return Math.min(1, 0.12 + best * 0.6);
}

// Solid for movement at a fine cell. Door cells are solid while the leaf is mostly shut.
export function solidCell(i, j, forHunter) {
  if (!inGrid(i, j)) return true;
  const n = idx(i, j);
  const k = kind[n];
  if (k === 0 || k === 3) return true;
  if (k === 2) { const d = doors[doorOf[n]]; return d.open < 0.6; }
  if (propBlock[n]) return true;
  return false;
}

export function blockedAt(x, z) { return solidCell(ci(x), ci(z), false); }

// Push a circle out of solid cells.
export function collideCircle(pos, r) {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    const i0 = ci(pos.x - r), i1 = ci(pos.x + r), j0 = ci(pos.z - r), j1 = ci(pos.z + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (!solidCell(i, j, false)) continue;
      const bx0 = i * CELL, bz0 = j * CELL;
      const nx = Math.max(bx0, Math.min(pos.x, bx0 + CELL));
      const nz = Math.max(bz0, Math.min(pos.z, bz0 + CELL));
      let dx = pos.x - nx, dz = pos.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          pos.x += dx / d * (r - d); pos.z += dz / d * (r - d);
        } else {
          // centre inside the cell: push out along the shortest axis
          const cx = bx0 + CELL / 2, cz = bz0 + CELL / 2;
          if (Math.abs(pos.x - cx) > Math.abs(pos.z - cz)) pos.x = pos.x > cx ? bx0 + CELL + r : bx0 - r;
          else pos.z = pos.z > cz ? bz0 + CELL + r : bz0 - r;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
}

// Straight line clear for walking (sampled on the fine grid).
export function lineClear(x0, z0, x1, z1, rad, forHunter) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const steps = Math.ceil(len / (CELL * 0.5)) + 1;
  const px = -dz / (len || 1) * rad, pz = dx / (len || 1) * rad;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = x0 + dx * t, z = z0 + dz * t;
    if (solidCell(ci(x), ci(z), forHunter)) return false;
    if (rad > 0 && (solidCell(ci(x + px), ci(z + pz), forHunter) || solidCell(ci(x - px), ci(z - pz), forHunter))) return false;
  }
  return true;
}

// Walls crossed by a straight line (for sound through walls).
export function wallsCrossed(x0, z0, x1, z1) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.ceil(len / (CELL * 0.5)) + 1;
  let walls = 0, inWall = false;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const i = ci(x0 + (x1 - x0) * t), j = ci(z0 + (z1 - z0) * t);
    const k = inGrid(i, j) ? kind[idx(i, j)] : 0;
    const solid = k === 0 || k === 3 || (k === 2 && doors[doorOf[idx(i, j)]].open < 0.3);
    if (solid && !inWall) walls++;
    inWall = solid;
  }
  return walls;
}

// ---------------------------------------------------------------- sound paths through the door graph
const _dist = new Float32Array(64);
const _done = new Uint8Array(64);
// Returns { d: effective distance, vx, vz: where the sound seems to come from for the listener at (x1, z1) }
export function soundPath(x0, z0, x1, z1, out) {
  const ra = roomAt(x0, z0), rb = roomAt(x1, z1);
  const straight = Math.hypot(x1 - x0, z1 - z0);
  out.d = straight; out.vx = x0; out.vz = z0; out.walls = 0; out.doors = 0;
  if (ra === rb || ra < 0 || rb < 0) {
    const w = ra === rb ? 0 : wallsCrossed(x0, z0, x1, z1);
    out.d = straight + w * 7; out.walls = w; return out;
  }
  // Dijkstra over doors
  const nd = doors.length;
  for (let k = 0; k < nd; k++) { _dist[k] = 1e9; _done[k] = 0; }
  const pen = (d) => (d.type === 'arch' ? 0 : (1 - d.open) * 5);
  for (const k of ROOMS[ra].doors) { const d = doors[k]; _dist[k] = Math.hypot(d.x - x0, d.z - z0) + pen(d); }
  let best = 1e9, bestDoor = -1;
  for (let it = 0; it < nd; it++) {
    let u = -1, du = 1e9;
    for (let k = 0; k < nd; k++) if (!_done[k] && _dist[k] < du) { du = _dist[k]; u = k; }
    if (u < 0 || du >= best) break;
    _done[u] = 1;
    const d = doors[u];
    for (const r of d.rooms) {
      if (r < 0) continue;
      if (r === rb) {
        const t = du + Math.hypot(x1 - d.x, z1 - d.z);
        if (t < best) { best = t; bestDoor = u; }
      }
      for (const k of ROOMS[r].doors) {
        if (_done[k]) continue;
        const e = doors[k];
        const t = du + Math.hypot(e.x - d.x, e.z - d.z) + pen(e);
        if (t < _dist[k]) _dist[k] = t;
      }
    }
  }
  const w = wallsCrossed(x0, z0, x1, z1);
  const through = straight + w * 7;
  if (bestDoor >= 0 && best <= through) {
    out.d = best;
    const d = doors[bestDoor];
    // seems to come from the doorway, pushed back by the distance behind it
    const rem = Math.max(0.01, best - Math.hypot(x1 - d.x, z1 - d.z));
    const dx = d.x - x1, dz = d.z - z1; const l = Math.hypot(dx, dz) || 1;
    out.vx = d.x + dx / l * Math.min(rem, 6); out.vz = d.z + dz / l * Math.min(rem, 6);
    out.doors = 1;
  } else { out.d = through; out.walls = w; }
  return out;
}

// ---------------------------------------------------------------- hunter navigation (0.5 m grid)
export const NW = Math.ceil(GW / 2), NH = Math.ceil(GH / 2);
const NN = NW * NH;
const navStatic = new Uint8Array(NN);
const navCost = new Float32Array(NN);
function buildNav() {
  for (let j = 0; j < NH; j++) for (let i = 0; i < NW; i++) {
    let ok = 1;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const fi = i * 2 + a, fj = j * 2 + b;
      if (!inGrid(fi, fj)) { ok = 0; continue; }
      const n = idx(fi, fj);
      if (kind[n] === 0 || kind[n] === 3 || propBlock[n]) ok = 0;
    }
    navStatic[j * NW + i] = ok;
  }
  // stay off the walls: cells next to anything solid cost more
  for (let j = 0; j < NH; j++) for (let i = 0; i < NW; i++) {
    let near = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= NW || jj >= NH || !navStatic[jj * NW + ii]) near++;
    }
    navCost[j * NW + i] = near ? 1.6 : 1;
  }
}
function navDoor(i, j) {
  for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
    const fi = i * 2 + a, fj = j * 2 + b;
    if (!inGrid(fi, fj)) continue;
    const n = idx(fi, fj);
    if (kind[n] === 2) return doors[doorOf[n]];
  }
  return null;
}
export const navOpts = { keys: null, avoid: null };
export function navWalkable(i, j) {
  if (i < 0 || j < 0 || i >= NW || j >= NH) return false;
  if (!navStatic[j * NW + i]) return false;
  const d = navDoor(i, j);
  if (d && d.locked) return !!(navOpts.keys && d.lock !== 'bar' && navOpts.keys.has(d.lock));
  return true;
}
const gScore = new Float32Array(NN), fScore = new Float32Array(NN);
const came = new Int32Array(NN), closed = new Uint8Array(NN), heapArr = new Int32Array(NN * 4);
let stamp = new Uint32Array(NN), curStamp = 0;
export function findPath(x0, z0, x1, z1, out) {
  out.length = 0;
  let si = Math.floor(x0 / 0.5), sj = Math.floor(z0 / 0.5);
  let ti = Math.floor(x1 / 0.5), tj = Math.floor(z1 / 0.5);
  const snap = (p) => {
    if (navWalkable(p[0], p[1])) return true;
    for (let r = 1; r < 6; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
      if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
      if (navWalkable(p[0] + a, p[1] + b)) { p[0] += a; p[1] += b; return true; }
    }
    return false;
  };
  const s = [si, sj], t = [ti, tj];
  if (!snap(s) || !snap(t)) return false;
  [si, sj] = s; [ti, tj] = t;
  curStamp++;
  let hn = 0;
  const start = sj * NW + si, goal = tj * NW + ti;
  const push = (n) => {
    let k = hn++; heapArr[k] = n;
    while (k > 0) { const p = (k - 1) >> 1; if (fScore[heapArr[p]] <= fScore[heapArr[k]]) break; const tmp = heapArr[p]; heapArr[p] = heapArr[k]; heapArr[k] = tmp; k = p; }
  };
  const pop = () => {
    const top = heapArr[0]; hn--; heapArr[0] = heapArr[hn];
    let k = 0;
    for (;;) { const l = k * 2 + 1, r = l + 1; let m = k;
      if (l < hn && fScore[heapArr[l]] < fScore[heapArr[m]]) m = l;
      if (r < hn && fScore[heapArr[r]] < fScore[heapArr[m]]) m = r;
      if (m === k) break; const tmp = heapArr[m]; heapArr[m] = heapArr[k]; heapArr[k] = tmp; k = m; }
    return top;
  };
  const h = (n) => { const i = n % NW, j = (n / NW) | 0; return Math.hypot(i - ti, j - tj); };
  stamp[start] = curStamp; gScore[start] = 0; fScore[start] = h(start); came[start] = -1; closed[start] = 0;
  push(start);
  let found = false, iter = 0;
  while (hn > 0 && iter++ < 12000) {
    const u = pop();
    if (u === goal) { found = true; break; }
    if (closed[u] && stamp[u] === curStamp) continue;
    closed[u] = 1;
    const ui = u % NW, uj = (u / NW) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const vi = ui + di, vj = uj + dj;
      if (!navWalkable(vi, vj)) continue;
      if (di && dj && (!navWalkable(ui + di, uj) || !navWalkable(ui, uj + dj))) continue;
      const v = vj * NW + vi;
      let cost = gScore[u] + (di && dj ? 1.4142 : 1) * navCost[v];
      if (navOpts.avoid) { const av = navOpts.avoid; const ddx = vi * 0.5 + 0.25 - av.x, ddz = vj * 0.5 + 0.25 - av.z; if (ddx * ddx + ddz * ddz < av.r * av.r) cost += 6; }
      if (stamp[v] !== curStamp) { stamp[v] = curStamp; gScore[v] = 1e9; closed[v] = 0; }
      if (closed[v]) continue;
      if (cost < gScore[v]) { gScore[v] = cost; fScore[v] = cost + h(v); came[v] = u; push(v); }
    }
  }
  if (!found) return false;
  const rev = [];
  for (let n = goal; n !== -1; n = came[n]) rev.push(n);
  rev.reverse();
  // string pull on the fine grid
  const pts = rev.map(n => [(n % NW) * 0.5 + 0.25, ((n / NW) | 0) * 0.5 + 0.25]);
  if (!solidCell(ci(x1), ci(z1), true) && Math.hypot(pts[pts.length - 1][0] - x1, pts[pts.length - 1][1] - z1) < 0.8) pts[pts.length - 1] = [x1, z1];
  let a = [x0, z0];
  let k = 0;
  while (k < pts.length) {
    let far = k;
    for (let m = pts.length - 1; m > k; m--) {
      if (lineClear(a[0], a[1], pts[m][0], pts[m][1], 0.3, true)) { far = m; break; }
    }
    out.push(pts[far]); a = pts[far]; k = far + 1;
  }
  return true;
}

// ---------------------------------------------------------------- mesh building
class Builder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.info = []; this.index = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, r, g, b, room, sky) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); this.col.push(r, g, b); this.info.push(room, sky);
    return this.count - 1;
  }
  geometry() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('info', new THREE.Float32BufferAttribute(this.info, 2));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.index, 1) : new THREE.Uint16BufferAttribute(this.index, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// A tessellated quad: origin o, edge vectors U and V (arrays), counts nu nv, normal n.
// uvf(x,y,z) gives [u,v]; shade(x,y,z) gives [r,g,b,sky].
function gridQuad(b, o, U, V, nu, nv, n, uvf, shade, room) {
  const base = b.count;
  for (let jv = 0; jv <= nv; jv++) for (let iu = 0; iu <= nu; iu++) {
    const s = iu / nu, t = jv / nv;
    const x = o[0] + U[0] * s + V[0] * t, y = o[1] + U[1] * s + V[1] * t, z = o[2] + U[2] * s + V[2] * t;
    const uv = uvf(x, y, z); const c = shade(x, y, z);
    b.vert(x, y, z, n[0], n[1], n[2], uv[0], uv[1], c[0], c[1], c[2], room, c[3]);
  }
  // winding: cross(U,V) . n
  const cx = U[1] * V[2] - U[2] * V[1], cy = U[2] * V[0] - U[0] * V[2], cz = U[0] * V[1] - U[1] * V[0];
  const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
  for (let jv = 0; jv < nv; jv++) for (let iu = 0; iu < nu; iu++) {
    const a = base + jv * (nu + 1) + iu, c = a + 1, d = a + nu + 1, e = d + 1;
    if (!flip) b.index.push(a, c, e, a, e, d); else b.index.push(a, e, c, a, d, e);
  }
}

function boxFaces(b, x0, y0, z0, x1, y1, z1, c, sky, room) {
  const sh = () => [c[0], c[1], c[2], sky];
  const uvx = (x, y, z) => [x + z, y];
  gridQuad(b, [x0, y0, z1], [x1 - x0, 0, 0], [0, y1 - y0, 0], 1, 1, [0, 0, 1], uvx, sh, room);
  gridQuad(b, [x0, y0, z0], [x1 - x0, 0, 0], [0, y1 - y0, 0], 1, 1, [0, 0, -1], uvx, sh, room);
  gridQuad(b, [x1, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], 1, 1, [1, 0, 0], uvx, sh, room);
  gridQuad(b, [x0, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], 1, 1, [-1, 0, 0], uvx, sh, room);
  gridQuad(b, [x0, y1, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], 1, 1, [0, 1, 0], (x, y, z) => [x, z], sh, room);
  gridQuad(b, [x0, y0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], 1, 1, [0, -1, 0], (x, y, z) => [x, z], sh, room);
}

// Extrude a 2D profile [[out, y], ...] along a straight wall run. Used for skirting, rails and cornices.
function extrudeAlong(b, x0, z0, x1, z1, nx, nz, profile, yBase, tint, room, sky) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const tx = (x1 - x0) / len, tz = (z1 - z0) / len;
  for (let k = 0; k < profile.length - 1; k++) {
    const [o0, y0] = profile[k], [o1, y1] = profile[k + 1];
    // segment normal in the (out, y) plane
    let sn = -(y1 - y0), sy = (o1 - o0);
    const l = Math.hypot(sn, sy) || 1; sn /= l; sy /= l;
    const N = [nx * sn, sy, nz * sn];
    const p0 = [x0 + nx * o0, yBase + y0, z0 + nz * o0];
    const U = [tx * len, 0, tz * len];
    const V = [nx * (o1 - o0), y1 - y0, nz * (o1 - o0)];
    const ao = 0.75 + 0.25 * Math.max(0, sy);
    gridQuad(b, p0, U, V, Math.max(1, Math.round(len / 1.5)), 1, N,
      (x, y, z) => [((x - x0) * tx + (z - z0) * tz), y * 2 + k * 0.1],
      () => [tint[0] * ao, tint[1] * ao, tint[2] * ao, sky], room);
  }
}

const SKIRT = [[0, 0], [0.022, 0], [0.022, 0.13], [0.012, 0.15], [0.012, 0.17], [0, 0.18]];
const RAIL = [[0, -0.035], [0.025, -0.03], [0.03, 0], [0.025, 0.025], [0, 0.035]];
const CORNICE = [[0, -0.28], [0.03, -0.26], [0.03, -0.22], [0.09, -0.15], [0.15, -0.06], [0.18, -0.03], [0.18, 0]];
const CASING = 0.11;
// the joinery and plasterwork kit (src/arch.js) replaces the plain extruded trims when it is on
export const KIT = { on: true };
export const wallRuns = [];

export function buildWorld() {
  rasterRooms();
  carveDoors();
  markWindows();
  rasterProps();
  computeOpenness();
  buildNav();
}

// Returns per room: { floor, ceiling, wallUpper, wallLower, trim } builders, keyed by material.
export function buildRoomMeshes() {
  const out = ROOMS.map(() => ({}));
  wallRuns.length = 0;
  const B = (room, mat) => (out[room][mat] || (out[room][mat] = new Builder()));

  ROOMS.forEach((r, k) => {
    const [x0, z0, x1, z1] = r.r;
    const h = r.h;
    const tint = r.tint;
    // ---- floor
    const fmat = 'floor_' + r.floor;
    const nx = Math.max(1, Math.round((x1 - x0) / 0.5)), nz = Math.max(1, Math.round((z1 - z0) / 0.5));
    gridQuad(B(k, fmat), [x0, 0, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], nx, nz, [0, 1, 0],
      (x, y, z) => [x, z],
      (x, y, z) => {
        const o = opennessAt(x, z);
        const ao = 0.3 + 0.7 * smooth(0.3, 0.97, o);
        const tf = r.floor === 'carpet' ? tint : [1, 1, 1];
        return [ao * tf[0], ao * tf[1], ao * tf[2], skyAt(x, z, k)];
      }, k);
    // ---- ceiling: finer where it sags round a hole or bellies, the vertices pulled down and the normals tilted
    const sags = HOLES.some(q => q.k === k) || SAGS.some(q => q.k === k);
    const cs = sags ? 0.3 : 1.0;
    const cnx = Math.max(1, Math.round((x1 - x0) / cs)), cnz = Math.max(1, Math.round((z1 - z0) / cs));
    const cb = B(k, 'ceiling'), cbase = cb.count, ibase = cb.index.length;
    gridQuad(cb, [x0, h, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], cnx, cnz, [0, -1, 0],
      (x, y, z) => [x, z],
      (x, y, z) => {
        const ex = Math.min(x - x0, x1 - x, z - z0, z1 - z);
        const ao = 0.55 + 0.45 * smooth(0.0, 1.2, ex);
        return [ao, ao, ao, skyAt(x, z, k) * 0.6];
      }, k);
    if (sags) {
      for (let v = cbase; v < cb.count; v++) {
        const x = cb.pos[v * 3], z = cb.pos[v * 3 + 2], e = 0.06;
        cb.pos[v * 3 + 1] = h - sagAt(k, x, z);
        const sx = (sagAt(k, x + e, z) - sagAt(k, x - e, z)) / (2 * e), sz = (sagAt(k, x, z + e) - sagAt(k, x, z - e)) / (2 * e);
        const l = Math.hypot(sx, 1, sz);
        cb.nor[v * 3] = -sx / l; cb.nor[v * 3 + 1] = -1 / l; cb.nor[v * 3 + 2] = -sz / l;
      }
      // cut the holes out of the mesh itself (no discard in the shader, which would cost the GPU its hidden surface
      // removal for every wall and floor that shares the program): drop the triangles inside, pull the vertices that
      // fall inside out onto the cut circle, which sits under the hole piece's torn rim
      const mine = HOLES.filter(q => q.k === k);
      if (mine.length) {
        const inside = new Uint8Array(cb.count - cbase);
        for (let v = cbase; v < cb.count; v++) {
          const x = cb.pos[v * 3], z = cb.pos[v * 3 + 2];
          for (const q of mine) {
            const Rc = q.r * 1.03, dx = x - q.x, dz = z - q.z, d = Math.hypot(dx, dz);
            if (d < Rc) {
              inside[v - cbase] = 1;
              const f = d > 1e-4 ? Rc / d : 0;
              cb.pos[v * 3] = q.x + dx * f; cb.pos[v * 3 + 2] = q.z + dz * f;
              cb.uv[v * 2] = cb.pos[v * 3]; cb.uv[v * 2 + 1] = cb.pos[v * 3 + 2];
              break;
            }
          }
        }
        const kept = cb.index.slice(0, ibase);
        for (let t = ibase; t < cb.index.length; t += 3) {
          const a = cb.index[t], b2 = cb.index[t + 1], c = cb.index[t + 2];
          if (inside[a - cbase] && inside[b2 - cbase] && inside[c - cbase]) continue;
          kept.push(a, b2, c);
        }
        cb.index.length = 0; for (const i of kept) cb.index.push(i);
      }
    }
    // ---- walls: walk each side in 0.25 steps, grouping cells by what lies beyond
    const sides = [
      { name: 'n', fixed: z0, a0: x0, a1: x1, n: [0, 0, 1], outer: (a) => [ci(a), Math.round(z0 / CELL) - 1] },
      { name: 's', fixed: z1, a0: x0, a1: x1, n: [0, 0, -1], outer: (a) => [ci(a), Math.round(z1 / CELL)] },
      { name: 'w', fixed: x0, a0: z0, a1: z1, n: [1, 0, 0], outer: (a) => [Math.round(x0 / CELL) - 1, ci(a)] },
      { name: 'e', fixed: x1, a0: z0, a1: z1, n: [-1, 0, 0], outer: (a) => [Math.round(x1 / CELL), ci(a)] },
    ];
    const wallMatU = 'wall_' + r.wall;
    const wallMatL = r.wall === 'tile' ? 'wall_tilelow' : (r.wall === 'panel' ? 'wall_panel' : 'wall_wains');
    const wains = r.wall === 'tile' ? 1.5 : r.wains;
    for (const sd of sides) {
      const steps = Math.round((sd.a1 - sd.a0) / CELL);
      let runStart = 0, runSig = null, runInfo = null;
      const flush = (endStep) => {
        if (runSig === null) return;
        const a = sd.a0 + runStart * CELL, bnd = sd.a0 + endStep * CELL;
        emitWallRun(k, r, sd, a, bnd, runInfo, wallMatU, wallMatL, wains, B);
      };
      for (let s = 0; s <= steps; s++) {
        let sig = null, info = null;
        if (s < steps) {
          const a = sd.a0 + (s + 0.5) * CELL;
          const [oi, oj] = sd.outer(a);
          const kk = inGrid(oi, oj) ? kind[idx(oi, oj)] : 0;
          if (kk === 0) { sig = 'solid'; info = { type: 'solid' }; }
          else if (kk === 3) { const w = windows[winOf[idx(oi, oj)]]; sig = 'win' + w.index; info = { type: 'win', w }; }
          else if (kk === 2) { const d = doors[doorOf[idx(oi, oj)]]; sig = 'door' + d.index; info = { type: 'door', d }; }
          else { sig = 'open'; info = { type: 'open' }; }
        }
        if (sig !== runSig) { flush(s); runStart = s; runSig = sig; runInfo = info; }
      }
    }
  });

  // ---- door reveals, thresholds and casings
  doors.forEach((d) => {
    const room = d.rooms[0] >= 0 ? d.rooms[0] : d.rooms[1];
    const b = B(room, 'trim');
    const tint = [0.55, 0.42, 0.33];
    const sky = 0;
    const half = d.w / 2;
    const t0 = d.dir === 'x' ? ci(d.x) * CELL : ci(d.z) * CELL; // wall slab start along the passage axis
    const t1 = t0 + CELL;
    if (d.dir === 'x') {
      // jambs: faces at z = d.z - half (normal +z) and z = d.z + half (normal -z)
      gridQuad(b, [t0, 0, d.z - half], [CELL, 0, 0], [0, d.h, 0], 1, 3, [0, 0, 1], (x, y, z) => [x * 2, y], () => [0.8, 0.8, 0.8, sky], room);
      gridQuad(b, [t0, 0, d.z + half], [CELL, 0, 0], [0, d.h, 0], 1, 3, [0, 0, -1], (x, y, z) => [x * 2, y], () => [0.8, 0.8, 0.8, sky], room);
      if (d.type !== 'arch' || true) gridQuad(b, [t0, d.h, d.z - half], [CELL, 0, 0], [0, 0, d.w], 1, 2, [0, -1, 0], (x, y, z) => [x, z], () => [0.6, 0.6, 0.6, sky], room);
      gridQuad(b, [t0 - 0.02, 0.005, d.z - half], [CELL + 0.04, 0, 0], [0, 0, d.w], 1, 2, [0, 1, 0], (x, y, z) => [x, z], () => [0.6, 0.6, 0.6, sky], room);
      for (const side of [-1, 1]) {
        const fx = side < 0 ? t0 : t1;
        if (!KIT.on) casing(b, fx, d.z, side, 'x', half, d.h, tint, room, d.rooms[side < 0 ? 0 : 1] >= 0);
      }
    } else {
      gridQuad(b, [d.x - half, 0, t0], [0, 0, CELL], [0, d.h, 0], 1, 3, [1, 0, 0], (x, y, z) => [z * 2, y], () => [0.8, 0.8, 0.8, sky], room);
      gridQuad(b, [d.x + half, 0, t0], [0, 0, CELL], [0, d.h, 0], 1, 3, [-1, 0, 0], (x, y, z) => [z * 2, y], () => [0.8, 0.8, 0.8, sky], room);
      gridQuad(b, [d.x - half, d.h, t0], [d.w, 0, 0], [0, 0, CELL], 2, 1, [0, -1, 0], (x, y, z) => [x, z], () => [0.6, 0.6, 0.6, sky], room);
      gridQuad(b, [d.x - half, 0.005, t0 - 0.02], [d.w, 0, 0], [0, 0, CELL + 0.04], 2, 1, [0, 1, 0], (x, y, z) => [x, z], () => [0.6, 0.6, 0.6, sky], room);
      for (const side of [-1, 1]) {
        const fz = side < 0 ? t0 : t1;
        if (!KIT.on) casing(b, d.x, fz, side, 'z', half, d.h, tint, room, d.rooms[side < 0 ? 0 : 1] >= 0);
      }
    }
  });

  // ---- window reveals and sills
  windows.forEach((w) => {
    const b = B(w.room, 'trim');
    const r = ROOMS[w.room];
    const T = CELL;
    const sky = 1;
    const c = [0.75, 0.72, 0.68];
    if (w.axis === 2) {
      const zin = w.plane, zout = w.plane - w.inward * T;
      const zz = Math.min(zin, zout);
      // sill (top face), extends into the room a little
      if (!KIT.on) {
      gridQuad(b, [w.from - 0.06, w.sill, zz - (w.inward < 0 ? 0.08 : 0)], [w.width + 0.12, 0, 0], [0, 0, T + 0.08], 2, 1, [0, 1, 0], (x, y, z) => [x, z], () => [...c, sky], w.room);
      gridQuad(b, [w.from - 0.06, w.sill - 0.05, w.inward > 0 ? zin + 0.08 : zin - 0.08], [w.width + 0.12, 0, 0], [0, 0.05, 0], 2, 1, [0, 0, w.inward], (x, y, z) => [x, y], () => [...c, sky], w.room);
      }
      gridQuad(b, [w.from, w.top, zz], [w.width, 0, 0], [0, 0, T], 2, 1, [0, -1, 0], (x, y, z) => [x, z], () => [...c, sky], w.room);
      gridQuad(b, [w.from, w.sill, zz], [0, 0, T], [0, w.top - w.sill, 0], 1, 3, [1, 0, 0], (x, y, z) => [z, y], () => [...c, sky], w.room);
      gridQuad(b, [w.to, w.sill, zz], [0, 0, T], [0, w.top - w.sill, 0], 1, 3, [-1, 0, 0], (x, y, z) => [z, y], () => [...c, sky], w.room);
    } else {
      const xin = w.plane, xout = w.plane - w.inward * T;
      const xx = Math.min(xin, xout);
      if (!KIT.on) {
      gridQuad(b, [xx - (w.inward < 0 ? 0.08 : 0), w.sill, w.from - 0.06], [T + 0.08, 0, 0], [0, 0, w.width + 0.12], 1, 2, [0, 1, 0], (x, y, z) => [x, z], () => [...c, sky], w.room);
      gridQuad(b, [w.inward > 0 ? xin + 0.08 : xin - 0.08, w.sill - 0.05, w.from - 0.06], [0, 0, w.width + 0.12], [0, 0.05, 0], 2, 1, [w.inward, 0, 0], (x, y, z) => [z, y], () => [...c, sky], w.room);
      }
      gridQuad(b, [xx, w.top, w.from], [T, 0, 0], [0, 0, w.width], 1, 2, [0, -1, 0], (x, y, z) => [x, z], () => [...c, sky], w.room);
      gridQuad(b, [xx, w.sill, w.from], [T, 0, 0], [0, w.top - w.sill, 0], 1, 3, [0, 0, 1], (x, y, z) => [x, y], () => [...c, sky], w.room);
      gridQuad(b, [xx, w.sill, w.to], [T, 0, 0], [0, w.top - w.sill, 0], 1, 3, [0, 0, -1], (x, y, z) => [x, y], () => [...c, sky], w.room);
    }
  });

  // glazing bars and a frame at the glass plane, matching the bars in the light patches
  windows.forEach((w) => {
    const b = B(w.room, 'trim');
    const c = [0.42, 0.4, 0.37], sky = 1;
    const g = w.plane - w.inward * 0.18;
    const panes = Math.max(1, Math.round(w.width / 0.55));
    const pw = w.width / panes;
    const bars = [];
    for (let i = 0; i <= panes; i++) {
      const t = i === 0 || i === panes ? 0.05 : 0.022;
      const u = w.from + i * pw;
      bars.push([u - t, w.sill, u + t, w.top]);
    }
    for (let y = w.sill; y <= w.top + 0.001; y += 0.62) {
      const t = (y === w.sill) ? 0.05 : 0.022;
      bars.push([w.from, y - t, w.to, y + t]);
    }
    bars.push([w.from, w.top - 0.05, w.to, w.top]);
    for (const [u0, y0, u1, y1] of bars) {
      const d0 = g - 0.025, d1 = g + 0.025;
      if (w.axis === 2) boxFaces(b, u0, y0, d0, u1, y1, d1, c, sky, w.room);
      else boxFaces(b, d0, y0, u0, d1, y1, u1, c, sky, w.room);
    }
  });

  // gallery runner carpet
  ROOMS.forEach((r, k) => {
    if (!r.runner) return;
    const [x0, z0, x1, z1] = r.r;
    const mid = (z0 + z1) / 2;
    gridQuad(B(k, 'runner'), [x0 + 0.6, 0.008, mid - 0.7], [x1 - x0 - 1.2, 0, 0], [0, 0, 1.4], Math.round((x1 - x0) / 0.5), 2, [0, 1, 0],
      (x, y, z) => [(x - x0) / 1.4, (z - (mid - 0.7)) / 1.4],
      (x, y, z) => { const ao = 0.4 + 0.6 * smooth(0.3, 0.97, opennessAt(x, z)); return [ao, ao, ao, skyAt(x, z, k)]; }, k);
  });

  return out.map(m => {
    const g = {};
    for (const key in m) { const geo = m[key].geometry(); if (geo) g[key] = geo; }
    return g;
  });

  function casing(b, x, z, side, dir, half, h, tint, room, has) {
    if (!has) return;
    const o = 0.025, W = CASING;
    const sky = 0;
    const c = (x2, y2, z2) => [tint[0], tint[1], tint[2], sky];
    if (dir === 'x') {
      const fx = x + side * o;
      const n = [side, 0, 0];
      // two uprights and the head; front faces plus the thin outer edges
      gridQuad(b, [fx, 0, z - half - W], [0, 0, W], [0, h + W, 0], 1, 2, n, (x2, y2, z2) => [z2 * 3, y2], c, room);
      gridQuad(b, [fx, 0, z + half], [0, 0, W], [0, h + W, 0], 1, 2, n, (x2, y2, z2) => [z2 * 3, y2], c, room);
      gridQuad(b, [fx, h, z - half], [0, 0, 2 * half], [0, W, 0], 2, 1, n, (x2, y2, z2) => [z2, y2 * 3], c, room);
      const ex = side > 0 ? x : x - o;
      gridQuad(b, [ex, 0, z - half - W], [o, 0, 0], [0, h + W, 0], 1, 2, [0, 0, -1], (x2, y2, z2) => [x2, y2], c, room);
      gridQuad(b, [ex, 0, z + half + W], [o, 0, 0], [0, h + W, 0], 1, 2, [0, 0, 1], (x2, y2, z2) => [x2, y2], c, room);
      gridQuad(b, [ex, h + W, z - half - W], [o, 0, 0], [0, 0, 2 * half + 2 * W], 1, 1, [0, 1, 0], (x2, y2, z2) => [x2, z2], c, room);
    } else {
      const fz = z + side * o;
      const n = [0, 0, side];
      gridQuad(b, [x - half - W, 0, fz], [W, 0, 0], [0, h + W, 0], 1, 2, n, (x2, y2, z2) => [x2 * 3, y2], c, room);
      gridQuad(b, [x + half, 0, fz], [W, 0, 0], [0, h + W, 0], 1, 2, n, (x2, y2, z2) => [x2 * 3, y2], c, room);
      gridQuad(b, [x - half, h, fz], [2 * half, 0, 0], [0, W, 0], 2, 1, n, (x2, y2, z2) => [x2, y2 * 3], c, room);
      const ez = side > 0 ? z : z - o;
      gridQuad(b, [x - half - W, 0, ez], [0, 0, o], [0, h + W, 0], 1, 2, [-1, 0, 0], (x2, y2, z2) => [z2, y2], c, room);
      gridQuad(b, [x + half + W, 0, ez], [0, 0, o], [0, h + W, 0], 1, 2, [1, 0, 0], (x2, y2, z2) => [z2, y2], c, room);
      gridQuad(b, [x - half - W, h + W, ez], [2 * half + 2 * W, 0, 0], [0, 0, o], 1, 1, [0, 1, 0], (x2, y2, z2) => [x2, z2], c, room);
    }
  }
}

function emitWallRun(k, r, sd, a, bnd, info, matU, matL, wains, B) {
  if (info.type === 'open') return;
  const h = r.h;
  const spans = [];
  if (info.type === 'solid') spans.push([0, h]);
  else if (info.type === 'win') { spans.push([0, info.w.sill]); spans.push([info.w.top, h]); }
  else if (info.type === 'door') spans.push([info.d.h, h]);
  const n = sd.n;
  const horiz = sd.name === 'n' || sd.name === 's';
  const P = (along, y) => horiz ? [along, y, sd.fixed] : [sd.fixed, y, along];
  const len = bnd - a;
  const U = horiz ? [len, 0, 0] : [0, 0, len];
  const nu = Math.max(1, Math.round(len / 0.5));
  const [x0, z0, x1, z1] = r.r;
  const shade = (x, y, z) => {
    // corner darkening along the wall and contact shadow at floor and ceiling
    const along = horiz ? x : z;
    const e = Math.min(along - sd.a0, sd.a1 - along);
    const corner = 0.55 + 0.45 * smooth(0.0, 0.9, e);
    const vert = (1 - 0.45 * Math.exp(-y / 0.22)) * (1 - 0.4 * Math.exp(-(h - y) / 0.4));
    const ao = corner * vert;
    const t = r.tint;
    return [ao * t[0], ao * t[1], ao * t[2], skyAt(x + n[0] * 0.3, z + n[2] * 0.3, k) * 0.9];
  };
  const uvf = (x, y, z) => [horiz ? x : z, y];
  for (const [y0, y1] of spans) {
    if (y1 - y0 < 0.01) continue;
    // split at the wainscot line
    const cuts = [y0];
    if (wains > 0 && wains > y0 && wains < y1) cuts.push(wains);
    cuts.push(y1);
    for (let c = 0; c < cuts.length - 1; c++) {
      const ya = cuts[c], yb = cuts[c + 1];
      const lower = wains > 0 && yb <= wains + 1e-4;
      const mat = r.wall === 'panel' ? 'wall_panel' : (lower ? matL : matU);
      const nv = Math.max(1, Math.min(6, Math.round((yb - ya) / 0.6)));
      const uv2 = lower ? (x, y, z) => [horiz ? x : z, y / wains] : uvf;
      gridQuad(B(k, mat), P(a, ya), U, [0, yb - ya, 0], nu, nv, n, uv2, shade, k);
    }
  }
  wallRuns.push({ k, side: sd.name, n, fixed: sd.fixed, a, b: bnd, a0: sd.a0, a1: sd.a1, info });
  if (KIT.on) return;
  // mouldings: skirting along solid, window and below-window runs; rail at wainscot; cornice at ceiling
  const tb = B(k, 'trim');
  const trimTint = r.wall === 'tile' ? [0.5, 0.5, 0.48] : [0.42, 0.3, 0.22];
  const sky = 0.1;
  const A = P(a, 0), Bp = P(bnd, 0);
  if (info.type !== 'door') {
    extrudeAlong(tb, A[0], A[2], Bp[0], Bp[2], n[0], n[2], SKIRT, 0, trimTint, k, sky);
    if (wains > 0 && r.wall !== 'panel' && (info.type === 'solid' || (info.type === 'win' && info.w.sill > wains + 0.05)))
      extrudeAlong(tb, A[0], A[2], Bp[0], Bp[2], n[0], n[2], RAIL, wains, trimTint, k, sky);
  }
  if (r.wall !== 'tile' && r.wall !== 'brick' && r.wall !== 'plaster') {
    const top = info.type === 'win' ? info.w.top : (info.type === 'door' ? info.d.h : 0);
    if (h - top > 0.35) extrudeAlong(tb, A[0], A[2], Bp[0], Bp[2], n[0], n[2], CORNICE, h, [0.7, 0.68, 0.64], k, sky);
  }
}

function smooth(e0, e1, x) { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

// Wetness and glass lookups for footsteps
export function wetAt(x, z) {
  let w = 0;
  for (const [px, pz, r] of PUDDLES) { const d = Math.hypot(x - px, z - pz); if (d < r) w = Math.max(w, 1 - d / r); }
  return w;
}
export function glassAt(x, z) {
  for (const [px, pz, r] of GLASS) if (Math.hypot(x - px, z - pz) < r) return true;
  return false;
}

// Which rooms can be seen from a room: through open doors, two hops deep, plus arches.
export function visibleRooms(room, outSet) {
  outSet.clear();
  if (room < 0) { for (let k = 0; k < ROOMS.length; k++) outSet.add(k); return outSet; }
  outSet.add(room);
  for (const dk of ROOMS[room].doors) {
    const d = doors[dk];
    if (d.open < 0.05) continue;
    for (const r2 of d.rooms) {
      if (r2 < 0 || outSet.has(r2)) continue;
      outSet.add(r2);
    }
  }
  // second hop for long sight lines (gallery, lobby arch)
  const first = Array.from(outSet);
  for (const r1 of first) {
    if (r1 === room) continue;
    for (const dk of ROOMS[r1].doors) {
      const d = doors[dk];
      if (d.open < 0.3) continue;
      for (const r2 of d.rooms) if (r2 >= 0) outSet.add(r2);
    }
  }
  return outSet;
}
