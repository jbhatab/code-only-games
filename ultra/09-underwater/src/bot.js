// The built in player. It only ever touches the same input layer a person does:
// it moves the view like a mouse, holds swim and scan, and presses the craft keys.
import { input } from './input.js';
import { G, basis } from './game.js';
import { W } from './world.js';
import { eco } from './eco.js';
import { RECIPES, RECIPE_INDEX, SPECIES } from './config.js';
import { field, fieldCheap, gradient, axisX, axisZ, wallR, Z_SCALE, LANTERN } from './field.js';
import { clamp } from './util.js';

const PLAN = ['fins', 'tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'flares', 'weave', 'shell3', 'jet', 'sonar'];
const ESSENTIAL = ['tank1', 'shell1', 'lamp', 'shell2', 'tank2', 'flares', 'shell3'];

const B = {
  on: false, goal: null, goalT: 0, stuckT: 0, lastD: 1e9, escapeT: 0, ex: 0, ey: 0, ez: 0,
  black: new Map(), breatheUntil: 0, scanSp: -1, scanId: -1, scanT: 0, think: 0, mode: '',
  flareCd: 0, lampOffT: 0,
};
export const botState = B;

export function setBot(on) {
  B.on = on;
  input.botOn = on;
  if (!on) { input.move.x = input.move.y = input.move.z = 0; input.scan = false; input.steer.x = input.steer.y = 0; }
  B.goal = null;
}

function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function safeY(y) { return Math.max(y, G.p.rating + 4); }

function reachable(r) {
  const p = G.p;
  for (const k in r.cost) {
    if ((G.inv[k] || 0) >= r.cost[k]) continue;
    let any = false;
    for (const n of W.nodes) if (n.type === k && n.alive && n.y > p.rating + 3) { any = true; break; }
    if (!any) return false;
  }
  return true;
}
// materials for the next few recipes we can actually finish from here
function wantInventory() {
  const want = { scrap: 0, kelp: 0, shell: 0, glow: 0, nodule: 0 };
  let count = 0;
  for (const id of PLAN) {
    if (G.crafted[id]) continue;
    const r = RECIPES[RECIPE_INDEX[id]];
    if (!reachable(r)) continue;
    for (const k in r.cost) want[k] += r.cost[k];
    if (++count >= 2) break;
  }
  return want;
}
function nextKey() { return RECIPES.find((r) => r.key && !G.crafted[r.id]); }

function nearestAir(p) {
  let best = null, bd = 1e9;
  for (const a of W.air) {
    if (a.kind === 'pod' && a.cd > 0) continue;
    if (a.y < p.rating + 2) continue;
    const d = Math.hypot(a.x - p.x, (a.y - p.y) * 1.2, a.z - p.z);
    if (d < bd) { bd = d; best = a; }
  }
  return { a: best, d: bd };
}

function chooseGoal() {
  const p = G.p;
  const now = G.time;
  // 1. air first, with a margin that grows with distance
  const air = nearestAir(p);
  const speed = 7.5 * p.thrustMul;
  const need = air.d / speed * 1.25 + 7;
  if (air.a && (p.o2 < need || now < B.breatheUntil)) {
    if (now >= B.breatheUntil) B.breatheUntil = now + 60;
    if (p.o2 > p.o2Max * 0.96) B.breatheUntil = 0;
    else {
      const top = air.a.kind === 'wreck' ? 0 : air.a.kind === 'pod' ? 0 : 2.5;
      return { kind: 'air', x: air.a.x, y: air.a.y + top, z: air.a.z, r: air.a.kind === 'pod' ? 1.2 : 1.6 };
    }
  }
  // 2. craft whatever the plan allows right now
  for (const id of PLAN) {
    const r = RECIPES[RECIPE_INDEX[id]];
    if (G.crafted[id]) continue;
    let ok = !(r.need && G.scannedCount < r.need);
    for (const k in r.cost) if ((G.inv[k] || 0) < r.cost[k]) ok = false;
    if (ok) { input.actions.push('craft:' + id); return B.goal; }
  }
  // 3. species the next shell needs (or any unscanned one close by)
  const key = nextKey();
  const needSpecies = key && key.need && G.scannedCount < key.need;
  {
    let best = null, bd = needSpecies ? 140 : 18;
    eco.forEachScannable(p.x, p.y, p.z, needSpecies ? 140 : 20, (sp, id, x, y, z) => {
      if (G.scanned[sp]) return;
      if (y < p.rating + 3) return;
      const k = sp + ':' + id;
      if (B.black.has(k) && B.black.get(k) > now) return;
      const d = Math.hypot(x - p.x, y - p.y, z - p.z) + (sp === 10 ? 25 : 0);
      if (d < bd) { bd = d; best = { kind: 'scan', sp, id, x, y, z, r: sp === 10 ? 30 : 13, stop: sp === 10 ? 26 : sp === 2 || sp === 3 ? 11 : 6 }; }
    });
    if (best) return best;
  }
  // 4. materials
  const want = wantInventory();
  {
    let best = null, bd = 1e9;
    for (const n of W.nodes) {
      if (!n.alive || (G.inv[n.type] || 0) >= want[n.type]) continue;
      if (n.y < p.rating + 3) continue;
      const k = 'n' + W.nodes.indexOf(n);
      if (B.black.has(k) && B.black.get(k) > now) continue;
      const d = Math.hypot(n.x - p.x, (n.y - p.y) * 1.3, n.z - p.z);
      if (d < bd) { bd = d; best = { kind: 'node', node: n, key: k, x: n.x, y: n.y + 0.8, z: n.z, r: 1.6 }; }
    }
    if (best && (bd < 160 || !G.crafted.shell3)) return best;
  }
  // 5. go down: the light, or explore deeper water we are allowed into
  if (G.crafted.shell3) return { kind: 'lantern', x: LANTERN.x, y: LANTERN.y + 4, z: LANTERN.z, r: 4 };
  const y = safeY(p.y - 25);
  const th = (now * 0.05) % (Math.PI * 2);
  return { kind: 'explore', x: axisX(y) + Math.cos(th) * wallR(y) * 0.4, y, z: axisZ(y) + Math.sin(th) * wallR(y) * 0.4 * Z_SCALE, r: 6 };
}

const g = { x: 0, y: 0, z: 0 };
const f = { x: 0, y: 0, z: 0 }, rt = { x: 0, y: 0, z: 0 };

// Steering target: when the goal is deep in the trench and we are still out on
// the shelf, first swim out over the trench; walls are approached from the open water.
function waypoint(p, goal) {
  const gy = goal.y;
  const ex = p.x - axisX(p.y), ez = (p.z - axisZ(p.y)) / Z_SCALE;
  const rho = Math.hypot(ex, ez);
  const insideHole = rho < wallR(Math.min(p.y, gy)) - 6;
  if (gy < p.y - 12 && !insideHole && gy < -60) {
    // head for a point inside the hole at our depth, toward the goal's side
    const th = Math.atan2((goal.z - axisZ(gy)) / Z_SCALE, goal.x - axisX(gy));
    const yy = Math.min(p.y, -45);
    const r = wallR(Math.min(yy - 10, gy)) * 0.55;
    return { x: axisX(yy) + Math.cos(th) * r, y: Math.min(p.y + 2, yy), z: axisZ(yy) + Math.sin(th) * r * Z_SCALE };
  }
  if (gy > p.y + 12 && p.y < -50) {
    // climbing: stay toward the middle of the trench until near the goal's depth
    const gx = goal.x - axisX(gy), gz = (goal.z - axisZ(gy)) / Z_SCALE;
    if (Math.hypot(gx, gz) > wallR(gy) - 8) {
      const th = Math.atan2(gz, gx);
      const r = wallR(p.y) * 0.5;
      return { x: axisX(p.y) + Math.cos(th) * r, y: Math.min(gy, p.y + 20), z: axisZ(p.y) + Math.sin(th) * r * Z_SCALE };
    }
  }
  return goal;
}

export function botTick(dt) {
  if (!B.on || G.phase !== 'play') return;
  const p = G.p;
  if (G.craftOpen) { input.actions.push('closeCraft'); return; }
  if (G.ending) { input.move.z = 0; input.scan = false; return; }
  B.think -= dt;
  B.flareCd -= dt;
  if (!B.goal || B.think <= 0 || (B.goal.kind === 'node' && !B.goal.node.alive)) {
    B.think = 0.5;
    const ng = chooseGoal();
    if (ng !== B.goal) { if (!B.goal || !ng || ng.kind !== B.goal.kind || Math.hypot(ng.x - B.goal.x, ng.y - B.goal.y, ng.z - B.goal.z) > 3) { B.stuckT = 0; B.lastD = 1e9; } B.goal = ng; }
  }
  const goal = B.goal;
  if (!goal) return;
  // follow a moving scan target
  if (goal.kind === 'scan') {
    const o = { x: 0, y: 0, z: 0 };
    if (eco.position(goal.sp, goal.id, o)) { goal.x = o.x; goal.y = o.y; goal.z = o.z; }
    else B.goal = null;
  }
  // danger: flares for hunters, the jet to escape
  let danger = null;
  for (const l of eco.lancers) if (l.state >= 2 && Math.hypot(l.x - p.x, l.y - p.y, l.z - p.z) < 14) danger = l;
  for (const a of eco.anglers) if (a.state === 1 && Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z) < 10) danger = a;
  // like a person, the bot does not always react in time
  if (danger && danger.state === 2 && danger.react === undefined) danger.react = Math.random() < 0.55;
  for (const l of eco.lancers) if (l.state < 2) l.react = undefined;
  if (danger && danger.react && p.flares > 0 && B.flareCd <= 0) { input.actions.push('flare'); B.flareCd = 6; }
  if (danger && G.crafted.jet && p.jetCd <= 0 && danger.state === 3) input.actions.push('jet');

  const wp = B.escapeT > 0 ? { x: B.ex, y: B.ey, z: B.ez } : waypoint(p, goal);
  B.escapeT -= dt;
  let dx = wp.x - p.x, dy = wp.y - p.y, dz = wp.z - p.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  const gd = Math.hypot(goal.x - p.x, goal.y - p.y, goal.z - p.z);
  const close = gd < 7 && B.escapeT <= 0;
  // avoid rock ahead, unless the goal itself is on the rock right here
  if (!close) {
    for (const look of [2.5, 5.5]) {
      const fx = p.x + dx * look, fy = p.y + dy * look, fz = p.z + dz * look;
      const fv = fieldCheap(fx, fy, fz);
      if (fv < 2.2) {
        gradient(fieldCheap, fx, fy, fz, g);
        const k = (2.2 - fv) * 0.6;
        dx += g.x * k; dy += g.y * k + 0.15; dz += g.z * k;
      }
    }
  }
  // keep clear of anglers on the floor and of the pressure limit
  for (const a of eco.anglers) {
    const ax = p.x - a.x, ay = p.y - a.y, az = p.z - a.z, ad = Math.hypot(ax, ay, az);
    if (ad < 11 && goal.kind !== 'lantern') { dx += ax / ad * 0.8; dy += 0.3; dz += az / ad * 0.8; }
  }
  if (p.y < p.rating + 2.5) dy += 1.0;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  // turn the view toward the heading like a mouse would
  const yawT = Math.atan2(-dx, -dz), pitchT = Math.asin(clamp(dy, -1, 1));
  let aimYaw = yawT, aimPitch = pitchT;
  const scanning = goal.kind === 'scan' && gd < goal.r * 1.6;
  if (scanning || close) {
    // look straight at the target
    const sx = goal.x - p.x, sy = goal.y - (p.y + 0.4), sz = goal.z - p.z;
    const sl = Math.hypot(sx, sy, sz) || 1;
    aimYaw = Math.atan2(-sx / sl, -sz / sl); aimPitch = Math.asin(clamp(sy / sl, -1, 1)) * (close && !scanning ? 0.5 : 1);
  }
  const ky = clamp(angDiff(aimYaw, p.yaw) * 0.18, -0.07, 0.07);
  const kp = clamp((aimPitch - p.pitch) * 0.18, -0.06, 0.06);
  input.look.x += ky; input.look.y += kp;
  basis(p.yaw, p.pitch, f, rt);
  // arrive: ask for the velocity we want and press the keys that close the gap
  const stopAt = goal.kind === 'scan' ? goal.stop : goal.kind === 'air' ? 0.5 : 0;
  const want = Math.max(goal.kind === 'scan' ? -3 : 0, Math.min(9 * p.thrustMul, (gd - stopAt) * 1.4));
  const vx = dx * want - p.vx, vy = dy * want - p.vy, vz = dz * want - p.vz;
  const fwd = (vx * f.x + vy * f.y + vz * f.z) / 2.5;
  const side = (vx * rt.x + vz * rt.z) / 2.5;
  const vert = (vy - f.y * (vx * f.x + vy * f.y + vz * f.z)) / 2.5;
  input.move.z = clamp(fwd, -1, 1);
  input.move.x = clamp(side, -1, 1);
  input.move.y = clamp(vert, -1, 1);
  input.scan = goal.kind === 'scan' && gd < goal.r * 1.5;
  // stuck: no progress for a while, back off upward toward the middle
  B.stuckT += dt;
  if (B.stuckT > 3) {
    const prog = B.lastD - gd;
    if (prog < 1.2 && goal.kind !== 'air' && !(goal.kind === 'scan' && gd < goal.r)) {
      if (goal.kind === 'node') B.black.set(goal.key, G.time + 25);
      if (goal.kind === 'scan') B.black.set(goal.sp + ':' + goal.id, G.time + 15);
      B.escapeT = 2;
      const y = p.y + 6;
      B.ex = axisX(y) + (p.x - axisX(y)) * 0.6; B.ey = y; B.ez = axisZ(y) + (p.z - axisZ(y)) * 0.6;
      B.goal = null;
    }
    B.stuckT = 0; B.lastD = gd;
  }
  if (goal.kind === 'scan' && G.scanned[goal.sp]) B.goal = null;
}
