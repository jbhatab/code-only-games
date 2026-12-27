// Group commands: how a drawn line, a tap or a sweep turns into regiment orders.
import { UNIT, T_INF, T_ARCH, T_CAV, T_CREW, FORWARD, FIELD } from './config.js';
import { R_FORMED, R_GONE } from './sim.js';
import { clamp } from './util.js';

const naturalWidth = (sim, R) => Math.max(1, Math.ceil(R.alive / UNIT[R.type].ranks) - 1) * R.sp + 0.7;

// Which way a line drawn from (x0,z0) to (x1,z1) should face for this team.
export function lineFacing(sim, team, x0, z0, x1, z1) {
  let dx = x1 - x0, dz = z1 - z0;
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  let nx = dz, nz = -dx;
  // face the enemy: their centre of mass if we know it, else forward
  let ex = 0, ez = 0, n = 0;
  for (const R of sim.regs) {
    if (R.team === team || R.state === R_GONE || R.alive <= 0) continue;
    ex += R.cx * R.alive; ez += R.cz * R.alive; n += R.alive;
  }
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  let tx = FORWARD[team], tz = 0;
  if (n) { tx = ex / n - mx; tz = ez / n - mz; }
  if (nx * tx + nz * tz < 0) { nx = -nx; nz = -nz; }
  return [nx, nz];
}

function lateral(R, ox, oz, dx, dz) { return (R.cx - ox) * dx + (R.cz - oz) * dz; }

// Form the chosen regiments along a line: spears in front, bows behind, knights on the wings.
export function formLine(sim, regs, team, x0, z0, x1, z1) {
  const use = regs.filter((R) => sim.usable(R));
  if (!use.length) return [];
  let [nx, nz] = lineFacing(sim, team, x0, z0, x1, z1);
  // run the line from left to right as seen facing the enemy
  let dx = x1 - x0, dz = z1 - z0;
  let L = Math.hypot(dx, dz);
  if (L < 0.01) { dx = -nz; dz = nx; L = 0.01; } else { dx /= L; dz /= L; }
  const rx = -nz, rz = nx;
  if (dx * rx + dz * rz < 0) { const tx = x0, tz = z0; x0 = x1; z0 = z1; x1 = tx; z1 = tz; dx = -dx; dz = -dz; }
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  const by = (t) => use.filter((R) => R.type === t);
  const inf = by(T_INF), arch = by(T_ARCH), cav = by(T_CAV), crew = by(T_CREW);
  const placed = [];
  const sortLat = (arr) => arr.sort((a, b) => lateral(a, mx, mz, dx, dz) - lateral(b, mx, mz, dx, dz));

  const front = inf.length ? inf : arch.length ? arch : cav.length ? cav : [];
  const wings = front === inf || front === arch ? cav : [];
  const behind = front === inf ? arch : [];
  sortLat(front); sortLat(wings); sortLat(behind);

  const wFront = front.reduce((s, R) => s + naturalWidth(sim, R), 0);
  const wWing = wings.reduce((s, R) => s + naturalWidth(sim, R), 0);
  // if the line is too short for everyone, the knights wait behind the ends of it
  const wingsOnLine = L >= (wFront + wWing) * 0.85 || !front.length;
  const total = Math.max(0.5, wFront + (wingsOnLine ? wWing : 0));
  const scale = clamp(L / total, front.length === 1 && !wings.length ? 0.25 : 0.5, 1.8);

  // lay out [left wings][front][right wings] centred on the line
  const leftW = wings.slice(0, Math.ceil(wings.length / 2));
  const rightW = wings.slice(Math.ceil(wings.length / 2));
  const row = wingsOnLine ? [...leftW, ...front, ...rightW] : front.slice();
  const span = row.reduce((s, R) => s + naturalWidth(sim, R) * scale, 0);
  let t = -span / 2;
  let frontLo = 0, frontHi = 0, frontDepth = 0;
  for (const R of row) {
    const w = naturalWidth(sim, R) * scale;
    const a = t + 0.3, b = t + w - 0.3;
    const cxa = mx + dx * a, cza = mz + dz * a, cxb = mx + dx * b, czb = mz + dz * b;
    sim.orderLine(R, cxa, cza, cxb, czb, nx, nz);
    if (front.includes(R)) {
      if (R === front[0]) frontLo = a;
      frontHi = b;
      frontDepth = Math.max(frontDepth, sim.depth(R));
    }
    placed.push(R);
    t += w;
  }
  if (!wingsOnLine) {
    // knights behind each end of the line, ready to ride round
    const back = frontDepth + 1.6;
    const place = (list, endT, sign) => {
      let tt = endT;
      for (const R of list) {
        const w = naturalWidth(sim, R);
        const a = sign < 0 ? tt : tt - w, b = sign < 0 ? tt + w : tt;
        const bx = mx - nx * back, bz = mz - nz * back;
        sim.orderLine(R, bx + dx * a, bz + dz * a, bx + dx * b, bz + dz * b, nx, nz);
        placed.push(R);
        tt += sign < 0 ? w : -w;
      }
    };
    place(leftW, -span / 2 - 0.4, -1);
    place(rightW, span / 2 + 0.4, 1);
  }
  // bows behind the spears, spread over the same frontage
  if (behind.length) {
    const back = frontDepth + 1.3;
    const bx = mx - nx * back, bz = mz - nz * back;
    const wb = behind.reduce((s, R) => s + naturalWidth(sim, R), 0);
    const room = Math.max(frontHi - frontLo, 2);
    const sc = clamp(room / wb, 0.6, 1.4);
    let tt = -(wb * sc) / 2;
    for (const R of behind) {
      const w = naturalWidth(sim, R) * sc;
      sim.orderLine(R, bx + dx * (tt + 0.25), bz + dz * (tt + 0.25), bx + dx * (tt + w - 0.25), bz + dz * (tt + w - 0.25), nx, nz);
      placed.push(R);
      tt += w;
    }
  }
  // engines well behind the centre
  if (crew.length) {
    const back = front.length ? frontDepth + (behind.length ? 4.6 : 2.6) : 0;
    const bx = mx - nx * back, bz = mz - nz * back;
    sortLat(crew);
    const gap = 3.2;
    crew.forEach((R, k) => {
      const o = (k - (crew.length - 1) / 2) * gap;
      const cx = clamp(bx + dx * o, FIELD.minX + 0.8, FIELD.maxX - 0.8), cz = clamp(bz + dz * o, FIELD.minZ + 0.8, FIELD.maxZ - 0.8);
      sim.orderMove(R, cx, cz, nx, nz);
      placed.push(R);
    });
  }
  return placed;
}

// Tap on the page: march there keeping the shape of the group.
export function moveGroup(sim, regs, x, z) {
  const use = regs.filter((R) => sim.usable(R));
  if (!use.length) return [];
  let cx = 0, cz = 0, n = 0;
  for (const R of use) { cx += R.ax * R.alive; cz += R.az * R.alive; n += R.alive; }
  cx /= n; cz /= n;
  for (const R of use) {
    const tx = use.length === 1 ? x : R.ax + (x - cx);
    const tz = use.length === 1 ? z : R.az + (z - cz);
    let fx = R.fx, fz = R.fz;
    // a lone regiment sent far turns to face where it is going if that is roughly forward
    const mdx = tx - R.ax, mdz = tz - R.az, md = Math.hypot(mdx, mdz);
    if (use.length === 1 && md > 2 && (mdx * FORWARD[R.team]) > -0.2 * md) { fx = mdx / md; fz = mdz / md; }
    sim.orderMove(R, tx, tz, fx, fz, md > 9);
    if (R.engine) R.engine.target = null;
  }
  return use;
}

// Sweep: every chosen regiment charges the best enemy in that direction.
export function charge(sim, regs, dx, dz) {
  const use = regs.filter((R) => sim.usable(R));
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  const hits = [];
  for (const R of use) {
    let best = null, bs = 1e9;
    for (const T of sim.regs) {
      if (T.team === R.team || T.state === R_GONE || T.alive <= 0 || T.garrison) continue;
      const ex = T.cx - R.cx, ez = T.cz - R.cz;
      const d = Math.hypot(ex, ez) || 1;
      const c = (ex * dx + ez * dz) / d;
      if (c < 0.35) continue;
      let s = d * (1 + 2.2 * (1 - c));
      if (T.state !== R_FORMED) s += 4;
      if (s < bs) { bs = s; best = T; }
    }
    if (R.type === T_CREW) {
      if (best) sim.orderBombard(R, { reg: best });
      continue;
    }
    if (best) {
      sim.orderAttack(R, best, R.type !== T_ARCH);
      hits.push(best);
    } else {
      sim.orderMove(R, R.ax + dx * 7, R.az + dz * 7, dx, dz, R.type !== T_ARCH);
    }
  }
  return hits;
}

export function attack(sim, regs, T) {
  const use = regs.filter((R) => sim.usable(R));
  for (const R of use) {
    if (R.type === T_CREW) sim.orderBombard(R, { reg: T });
    else sim.orderAttack(R, T, R.type === T_CAV);
  }
  return use;
}

export function bombard(sim, regs, target) {
  const use = regs.filter((R) => sim.usable(R) && R.type === T_CREW);
  for (const R of use) sim.orderBombard(R, target);
  return use;
}
