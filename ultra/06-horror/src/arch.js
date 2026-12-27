// The hotel's joinery and plasterwork, laid along every wall from the Blender kit (blender/build_arch.py):
// cornices and coving, picture and dado rails, skirting, fielded panelling, architraves on plinth blocks,
// window boards with aprons, shutters folded into the reveals, fluted pilasters, ceiling roses, column radiators
// and brass sconces. Corners are mitred by clamping each run's end vertices to the 45 degree plane.
import * as THREE from 'three';
import { ROOMS, PROPS, CELL } from './layout.js';
import { wallRuns, doors, windows, skyAt, ci } from './world.js';
import { getModel, newAcc, accToGeometry, propMaterial } from './props.js';

export const STATS = {};
const UP = [0, 1, 0];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const neg = (a) => [-a[0], -a[1], -a[2]];

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Lay a piece (model x along 0..unit) n times between s0 and s1 along A from O; model y along Y (times sy),
// model z along Z (times sz). lo / hi (y, z) give mitre limits for the first and last copies.
function run(acc, name, O, A, Y, Z, s0, s1, o) {
  const m = getModel(name);
  if (!m || s1 - s0 < 0.02) return;
  const unit = o.unit || 1, sy = o.sy || 1, sz = o.sz || 1;
  const n = o.single ? 1 : Math.max(1, Math.round((s1 - s0) / (o.seg || 1)));
  const L = (s1 - s0) / n, sx = L / unit;
  const caps = capsOf(m, unit);
  STATS[name] = (STATS[name] || 0) + n * (m.index.length / 3);
  for (let i = 0; i < n; i++) {
    const base = acc.pos.length / 3;
    for (let v = 0; v < m.count; v++) {
      const y = m.pos[v * 3 + 1] * sy, z = m.pos[v * 3 + 2] * sz;
      let s = s0 + i * L + m.pos[v * 3] * sx;
      if (o.lo && i === 0) s = Math.max(s, o.lo(y, z));
      if (o.hi && i === n - 1) s = Math.min(s, o.hi(y, z));
      const wx = O[0] + A[0] * s + Y[0] * y + Z[0] * z, wy = O[1] + A[1] * s + Y[1] * y + Z[1] * z, wz = O[2] + A[2] * s + Y[2] * y + Z[2] * z;
      acc.pos.push(wx, wy, wz);
      const nx = m.nor[v * 3] / sx, ny = m.nor[v * 3 + 1] / sy, nz = m.nor[v * 3 + 2] / sz;
      let ox = A[0] * nx + Y[0] * ny + Z[0] * nz, oy = A[1] * nx + Y[1] * ny + Z[1] * nz, oz = A[2] * nx + Y[2] * ny + Z[2] * nz;
      const l = Math.hypot(ox, oy, oz) || 1;
      acc.nor.push(ox / l, oy / l, oz / l);
      acc.col.push(m.col[v * 3], m.col[v * 3 + 1], m.col[v * 3 + 2]);
      acc.pm.push(m.mat[v]); acc.cv.push(m.cv[v]);
      acc.info.push(o.room, skyAt(wx + Z[0] * 0.3, wz + Z[2] * 0.3, o.room) * 0.9);
    }
    // end caps only where the run really ends square (inside a run or in a mitre they are never seen)
    const keep0 = i === 0 && !o.lo, keep1 = i === n - 1 && !o.hi;
    for (let t = 0; t < m.index.length; t += 3) {
      const c = caps[t / 3];
      if (c && !((c === 1 && keep0) || (c === 2 && keep1))) continue;
      acc.index.push(m.index[t] + base, m.index[t + 1] + base, m.index[t + 2] + base);
    }
  }
}

// per triangle: 1 = a cap at the start (normal -x, at x = 0), 2 = a cap at the end, 0 = anything else
const capCache = new Map();
function capsOf(m, unit) {
  if (capCache.has(m)) return capCache.get(m);
  const out = new Uint8Array(m.index.length / 3);
  for (let t = 0; t < out.length; t++) {
    let all0 = true, all1 = true;
    for (let j = 0; j < 3; j++) {
      const v = m.index[t * 3 + j];
      const x = m.pos[v * 3], nx = m.nor[v * 3];
      if (!(Math.abs(x) < 1e-3 && nx < -0.95)) all0 = false;
      if (!(Math.abs(x - unit) < 1e-3 && nx > 0.95)) all1 = false;
    }
    out[t] = all0 ? 1 : all1 ? 2 : 0;
  }
  capCache.set(m, out);
  return out;
}

// One copy placed with axes X, Y, Z (X x Y must equal Z or the faces turn inside out).
function place(acc, name, O, X, Y, Z, sx, sy, sz, room) {
  const m = getModel(name);
  if (!m) return;
  run(acc, name, [O[0], O[1], O[2]], X, Y, Z, 0, sx, { single: true, unit: 1, sy, sz, room });
}

const nearProp = (x, z, r, skip) => PROPS.some(p => !(skip && skip.includes(p.t)) && Math.hypot(p.p[0] - x, p.p[1] - z) < r + (p.col ? Math.max(p.col[0], p.col[1]) * 0.5 : 0.3));

export function buildArch(roomGroups, tier) {
  const phone = tier === 'phone';
  const accs = ROOMS.map(() => newAcc());      // mouldings: receive light, cast nothing
  const accC = ROOMS.map(() => newAcc());      // pieces that stand off the wall: cast shadows too
  const R = rng(9137);
  const style = (r) => {
    if (r.wall === 'brick') return null;
    if (r.wall === 'tile' || r.wall === 'plaster') return { cor: 'k_cove', ch: 0.17, sc: 0.8 };
    if (r.h >= 4.2) return { cor: phone || r.h < 6 ? 'k_cornice_lo' : 'k_cornice', ch: 0.4, sc: r.h >= 6 ? 1.0 : 0.8, pic: r.h - (r.h >= 6 ? 0.95 : 0.7) };
    if (r.h >= 3.3) return { cor: 'k_cornice_lo', ch: 0.4, sc: 0.6, pic: r.h - 0.55 };
    return { cor: 'k_cove', ch: 0.17, sc: 1.0, pic: r.h - 0.42 };
  };

  // ---- runs along the walls
  for (const W of wallRuns) {
    const r = ROOMS[W.k], st = style(r);
    const N = W.n, A = cross(UP, N);
    const horiz = W.side === 'n' || W.side === 's';
    const O = horiz ? [0, 0, W.fixed] : [W.fixed, 0, 0];
    const sgn = horiz ? A[0] : A[2];
    const sa = W.a * sgn, sb = W.b * sgn;
    const s0 = Math.min(sa, sb), s1 = Math.max(sa, sb);
    // which ends are room corners
    const c0 = (sgn > 0 ? Math.abs(W.a - W.a0) : Math.abs(W.b - W.a1)) < 1e-3;
    const c1 = (sgn > 0 ? Math.abs(W.b - W.a1) : Math.abs(W.a - W.a0)) < 1e-3;
    const lo = c0 ? (y, z) => s0 + z : null, hi = c1 ? (y, z) => s1 - z : null;
    const acc = accs[W.k];
    const type = W.info.type;
    const top = type === 'win' ? W.info.w.top : type === 'door' ? W.info.d.h : 0;
    const sill = type === 'win' ? W.info.w.sill : 99;
    const base = { room: W.k, lo, hi };
    if (st) {
      const ch = st.ch * st.sc;
      if (r.h - top > ch + 0.04) run(acc, st.cor, [O[0], r.h, O[2]], A, UP, N, s0, s1, { ...base, sy: st.sc, sz: st.sc, seg: st.cor === 'k_cornice' ? 1.1 * st.sc : 4 });
      if (st.pic && st.pic - top > 0.08 && r.wall !== 'tile' && r.wall !== 'plaster')
        run(acc, 'k_picrail', [O[0], st.pic, O[2]], A, UP, N, s0, s1, { ...base, seg: 4 });
    }
    if (type !== 'door') {
      run(acc, 'k_skirt', O, A, UP, N, s0, s1, { ...base, sy: r.wall === 'tile' ? 0.6 : 1, seg: 4 });
      const wains = r.wall === 'panel' ? 1.0 : r.wains;
      if (wains > 0 && r.wall !== 'tile' && (type === 'solid' || sill > wains + 0.05)) {
        run(acc, 'k_rail', [O[0], wains, O[2]], A, UP, N, s0, s1, { ...base, seg: 4 });
        // fielded panels under the rail, one bay to a metre or so
        run(acc, 'k_panel', [O[0], 0, O[2]], A, UP, N, s0, s1, { room: W.k, sy: wains - 0.02, seg: 1.05 });
        if (r.wall === 'panel' && type === 'solid') {
          const y0 = wains + 0.04, y1 = (st ? r.h - st.ch * st.sc : r.h) - 0.08;
          run(acc, 'k_panel_t', [O[0], y0, O[2]], A, UP, N, s0, s1, { room: W.k, sy: y1 - y0, seg: 1.05 });
        }
      }
    }
    // fluted pilasters in the grand rooms, standing on the floor and carrying the cornice
    if (!phone && type === 'solid' && st && st.ch > 0.3 && ['lobby', 'ballroom', 'dining', 'lounge', 'gallery'].includes(r.id)) {
      const len = s1 - s0;
      if (len >= 1.1) {
        const pts = [];
        const e0 = c0 ? 0.32 : 0.62, e1 = c1 ? 0.32 : 0.62;
        const inner = len - e0 - e1;
        if (r.id === 'gallery') { if (len >= 3) pts.push((s0 + s1) / 2); }
        else if (len < 2.4) { if (len > 1.3) pts.push((s0 + s1) / 2); }
        else {
          const k = Math.max(1, Math.round(inner / 3.8));
          for (let i = 0; i <= k; i++) pts.push(s0 + e0 + inner * i / k);
        }
        const yTop = r.h - st.ch * st.sc;
        for (const s of pts) {
          const P = [O[0] + A[0] * s, 0, O[2] + A[2] * s];
          if (nearProp(P[0], P[2], 0.5, ['chandelier'])) continue;
          const ac = accC[W.k];
          place(ac, 'k_pil_base', P, A, UP, N, 1, 1, 1, W.k);
          const capH = 0.38, y0 = 0.42, y1 = yTop - capH;
          if (y1 > y0) place(ac, 'k_pil_shaft', [P[0], y0, P[2]], A, UP, N, 1, y1 - y0, 1, W.k);
          place(ac, 'k_pil_cap', [P[0], y1, P[2]], A, UP, N, 1, 1, 1, W.k);
        }
      }
    }
  }

  // ---- doors: architraves on plinth blocks, both faces
  for (const d of doors) {
    const half = d.w / 2;
    const t0 = (d.dir === 'x' ? ci(d.x) : ci(d.z)) * CELL;
    const big = d.type !== 'single';
    const sy = big ? 1.3 : 1, sz = big ? 1.2 : 1, Wd = 0.15 * sy;
    for (const side of [-1, 1]) {
      const room = d.rooms[side < 0 ? 0 : 1];
      if (room < 0) continue;
      const N = d.dir === 'x' ? [side, 0, 0] : [0, 0, side];
      const T = d.dir === 'x' ? [0, 0, 1] : [1, 0, 0];
      const f = side < 0 ? t0 : t0 + CELL;
      const C = d.dir === 'x' ? [f, 0, d.z] : [d.x, 0, f];
      const acc = accs[room];
      for (const lat of [-1, 1]) {
        const Uv = lat < 0 ? neg(T) : T;
        const J = [C[0] + T[0] * half * lat, 0, C[2] + T[2] * half * lat];
        const A = cross(Uv, N);
        const upward = A[1] > 0;
        if (upward) run(acc, 'k_archi', J, A, Uv, N, 0.26, d.h + Wd, { room, sy, sz, hi: (u) => d.h + u, single: true, unit: 1 });
        else run(acc, 'k_archi', J, A, Uv, N, -(d.h + Wd), -0.26, { room, sy, sz, lo: (u) => -(d.h + u), single: true, unit: 1 });
        // the plinth block is symmetric across its width: place it upright from the other side of its width
        const U2 = upward ? Uv : neg(Uv);
        const J2 = upward ? J : [J[0] + Uv[0] * 0.16 * sy, 0, J[2] + Uv[2] * 0.16 * sy];
        run(acc, 'k_plinth', J2, UP, U2, cross(UP, U2), 0, 0.26, { room, sy, sz: 1, single: true, unit: 0.26 });
      }
      const A = cross(UP, N);
      const sc = dot(C, A);
      run(acc, 'k_archi', [C[0] - A[0] * sc, d.h, C[2] - A[2] * sc], A, UP, N, sc - half - Wd, sc + half + Wd,
        { room, sy, sz, single: true, lo: (u) => sc - half - u, hi: (u) => sc + half + u });
    }
  }

  // ---- windows: architraves, boards and aprons, shutters folded into the reveals, a radiator under the sill
  for (const w of windows) {
    const r = ROOMS[w.room];
    const room = w.room, acc = accs[room];
    const N = w.axis === 2 ? [0, 0, w.inward] : [w.inward, 0, 0];
    const T = w.axis === 2 ? [1, 0, 0] : [0, 0, 1];
    const C = w.axis === 2 ? [w.mid, 0, w.plane] : [w.plane, 0, w.mid];
    const half = w.width / 2;
    const big = w.width > 1.8 || w.top - w.sill > 3;
    const sy = big ? 1.25 : 1, Wd = 0.15 * sy;
    for (const lat of [-1, 1]) {
      const Uv = lat < 0 ? neg(T) : T;
      const J = [C[0] + T[0] * half * lat, 0, C[2] + T[2] * half * lat];
      const A = cross(Uv, N);
      if (A[1] > 0) run(acc, 'k_archi', J, A, Uv, N, w.sill, w.top + Wd, { room, sy, single: true, hi: (u) => w.top + u });
      else run(acc, 'k_archi', J, A, Uv, N, -(w.top + Wd), -w.sill, { room, sy, single: true, lo: (u) => -(w.top + u) });
    }
    const A = cross(UP, N);
    const sc = dot(C, A);
    const O = [C[0] - A[0] * sc, 0, C[2] - A[2] * sc];
    run(acc, 'k_archi', [O[0], w.top, O[2]], A, UP, N, sc - half - Wd, sc + half + Wd, { room, sy, single: true, lo: (u) => sc - half - u, hi: (u) => sc + half + u });
    run(acc, 'k_sill', [O[0], w.sill, O[2]], A, UP, N, sc - half - Wd - 0.04, sc + half + Wd + 0.04, { room, single: true });
    // shutters: one panelled leaf folded into each side of the reveal, some ajar, one in a while swung out
    const curtained = PROPS.some(p => p.t === 'curtain' && Math.hypot(p.p[0] - C[0], p.p[1] - C[2]) < half + 1.2);
    if (!w.frosted && !curtained && r.wall !== 'tile') {
      for (const lat of [-1, 1]) {
        const into = neg(N);
        const towards = lat < 0 ? T : neg(T);
        const roll = R();
        const th = roll < 0.18 ? 1.9 + R() * 0.6 : 0.06 + R() * 0.35;
        const X = [into[0] * Math.cos(th) + towards[0] * Math.sin(th), 0, into[2] * Math.cos(th) + towards[2] * Math.sin(th)];
        const Z = cross(X, UP);
        const hinge = [C[0] + T[0] * (half * lat) + towards[0] * 0.02, w.sill + 0.03, C[2] + T[2] * (half * lat) + towards[2] * 0.02];
        place(accC[room], 'k_shutter', hinge, X, UP, Z, 1, w.top - w.sill - 0.06, 1, room);
      }
    }
    // a column radiator under the sill where there is room for one
    if (!phone && !w.frosted && w.sill >= 0.72 && !nearProp(C[0] + N[0] * 0.3, C[2] + N[2] * 0.3, 0.45)) {
      const hgt = Math.min(1, (w.sill - 0.1) / 0.66);
      const wid = Math.min(1.2, w.width * 0.75) / 0.77;
      const P = [C[0] + N[0] * 0.04, 0, C[2] + N[2] * 0.04];
      place(accC[room], 'k_radiator', P, A, UP, N, wid, hgt, 1, room);
    }
  }

  // ---- ceiling roses: one over every chandelier, a small one in the middle of the better rooms
  const roses = [];
  for (const p of PROPS) if (p.t === 'chandelier') roses.push([p.p[0], p.p[1], 1.25, 'k_rose']);
  ROOMS.forEach((r, k) => {
    if (!['damask', 'stripe', 'panel'].includes(r.wall)) return;
    const [x0, z0, x1, z1] = r.r;
    if (r.id === 'gallery') { for (let x = x0 + 4.5; x < x1 - 3; x += 8.5) roses.push([x, (z0 + z1) / 2, 0.55, 'k_rose_lo']); return; }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const big = (x1 - x0) * (z1 - z0) > 60;
    if (!roses.some(q => q[0] > x0 && q[0] < x1 && q[1] > z0 && q[1] < z1)) roses.push([cx, cz, big ? 1.0 : 0.7, big && !phone ? 'k_rose' : 'k_rose_lo']);
  });
  for (const [x, z, s, nm] of roses) {
    const k = ROOMS.findIndex(r => x > r.r[0] && x < r.r[2] && z > r.r[1] && z < r.r[3]);
    if (k < 0) continue;
    place(accs[k], nm, [x, ROOMS[k].h, z], [1, 0, 0], UP, [0, 0, 1], s, s, s, k);
  }

  // ---- sconces either side of the doors in the public rooms and suites
  const SCONCE_ROOMS = ['lobby', 'ballroom', 'dining', 'lounge', 'gallery', 'suite5', 'suite6', 'suite7', 'writing'];
  for (const d of doors) {
    const half = d.w / 2;
    const t0 = (d.dir === 'x' ? ci(d.x) : ci(d.z)) * CELL;
    for (const side of [-1, 1]) {
      const room = d.rooms[side < 0 ? 0 : 1];
      if (phone || room < 0 || !SCONCE_ROOMS.includes(ROOMS[room].id)) continue;
      const N = d.dir === 'x' ? [side, 0, 0] : [0, 0, side];
      const T = d.dir === 'x' ? [0, 0, 1] : [1, 0, 0];
      const f = side < 0 ? t0 : t0 + CELL;
      const along = d.dir === 'x' ? d.z : d.x;
      const wallSide = d.dir === 'x' ? (side < 0 ? 'e' : 'w') : (side < 0 ? 's' : 'n');
      const y = Math.min(ROOMS[room].h - 0.6, d.h + 0.05);
      for (const lat of [-1, 1]) {
        const a = along + lat * (half + 0.15 * (d.type !== 'single' ? 1.3 : 1) + 0.2);
        const ok = wallRuns.some(W => W.k === room && W.side === wallSide && W.info.type === 'solid' && a > Math.min(W.a, W.b) + 0.2 && a < Math.max(W.a, W.b) - 0.2);
        if (!ok) continue;
        const P = d.dir === 'x' ? [f, y, a] : [a, y, f];
        place(accC[room], R() < 0.35 ? 'k_sconce_b' : 'k_sconce', P, cross(UP, N), UP, N, 1, 1, 1, room);
      }
    }
  }

  const meshes = [];
  const add = (list, cast) => list.forEach((acc, k) => {
    if (!acc.pos.length) return;
    const mesh = new THREE.Mesh(accToGeometry(acc), propMaterial);
    mesh.castShadow = cast; mesh.receiveShadow = true; mesh.userData.nearOnly = true;
    mesh.name = ROOMS[k].id + (cast ? ':kitc' : ':kit');
    roomGroups[k].add(mesh);
    meshes.push(mesh);
  });
  add(accs, false); add(accC, true);
  return meshes;
}
