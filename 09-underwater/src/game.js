// The simulation: player, air, pressure, scanning, gathering, crafting, the ending.
// Runs in fixed ticks of 1/60 s and never draws. Presentation reads G and G.events.
import { input } from './input.js';
import { field, gradient, metres, zoneAt, LANTERN, axisX, axisZ, Z_SCALE } from './field.js';
import { W } from './world.js';
import { RECIPES, RECIPE_INDEX, SPECIES, RATINGS, TUNE, MAT_KEYS } from './config.js';
import { eco } from './eco.js';
import { clamp, store } from './util.js';

export const DT = 1 / 60;

export const G = {
  phase: 'title', time: 0, playTime: 0, tick: 0,
  over: false, win: false, cause: '', score: 0, best: 0,
  p: null, inv: null, crafted: null, craftedCount: 0, scanned: null, scannedCount: 0,
  scan: null, craftOpen: false, events: [], ending: null, sonar: null, flares: [],
  maxDepthM: 0, zone: 0, threat: 0, warn: '', project: null, camFwd: { x: 0, y: 0, z: -1 }, camPos: { x: 0, y: 0, z: 0 },
  limitWarnT: 0, lowAirT: 0, stats: { bites: 0, stings: 0, airStops: 0 },
};

export function emit(type, data) {
  if (G.events.length > 200) G.events.shift();
  G.events.push(Object.assign({ type }, data));
}

export function resetGame() {
  const s = W.spawn;
  G.p = {
    x: s.x, y: s.y, z: s.z, vx: 0, vy: 0, vz: 0,
    yaw: s.yaw, pitch: -0.24, bodyYaw: s.yaw, bodyPitch: 0, roll: 0,
    o2: TUNE.o2Base, o2Max: TUNE.o2Base, hull: TUNE.hullBase, hullMax: TUNE.hullBase,
    rating: RATINGS[0], thrustMul: 1, lampOn: true, lampLevel: 0, flares: 0,
    jetCd: 0, sonarCd: 0, dashT: 0, hurtT: 0, lastHurt: -10, speed: 0, kick: 0, breath: 0,
    reachT: 0, scanArm: 0, regen: 0, inAir: false, thrusting: 0,
  };
  G.inv = Object.fromEntries(MAT_KEYS.map((k) => [k, 0]));
  G.crafted = {}; G.craftedCount = 0;
  G.scanned = {}; G.scannedCount = 0;
  G.scan = { sp: -1, id: -1, prog: 0, lockSp: -1, lockId: -1, lockT: 0, x: 0, y: 0, z: 0, inRange: false, active: false, flash: 0 };
  G.craftOpen = false; G.ending = null; G.sonar = null; G.flares.length = 0;
  G.over = false; G.win = false; G.cause = ''; G.score = 0; G.playTime = 0;
  G.maxDepthM = 0; G.zone = 0; G.threat = 0; G.warn = '';
  G.limitWarnT = 0; G.lowAirT = 0; G.stats = { bites: 0, stings: 0, airStops: 0 };
  for (const n of W.nodes) { n.alive = true; n.t = 0; }
  for (const a of W.air) a.cd = 0;
  eco.reset();
}

export function startPlay() {
  resetGame();
  G.phase = 'play';
  emit('start');
}

// ---------------------------------------------------------------------------
const tmpN = { x: 0, y: 0, z: 0 };
const fwd = { x: 0, y: 0, z: -1 }, right = { x: 1, y: 0, z: 0 };
export function basis(yaw, pitch, f = fwd, r = right) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  f.x = -sy * cp; f.y = sp; f.z = -cy * cp;
  r.x = cy; r.y = 0; r.z = -sy;
  return f;
}

export function hurt(amount, kind, fromX, fromY, fromZ) {
  const p = G.p;
  if (!p || G.phase !== 'play' || G.ending) return;
  p.hull -= amount;
  p.hurtT = 1;
  p.lastHurt = G.time;
  if (kind === 'bite') G.stats.bites++;
  if (kind === 'sting') G.stats.stings++;
  if (fromX !== undefined) {
    const dx = p.x - fromX, dy = p.y - fromY, dz = p.z - fromZ;
    const l = Math.hypot(dx, dy, dz) || 1;
    const k = kind === 'bite' ? 7 : 4;
    p.vx += dx / l * k; p.vy += dy / l * k; p.vz += dz / l * k;
  }
  emit('hurt', { amount, kind });
}

function handleActions() {
  const p = G.p;
  while (input.actions.length) {
    const a = input.actions.shift();
    if (a === 'toggleCraft') { G.craftOpen = !G.craftOpen; emit(G.craftOpen ? 'openCraft' : 'closeCraft'); continue; }
    if (a === 'openCraft') { if (!G.craftOpen) { G.craftOpen = true; emit('openCraft'); } continue; }
    if (a === 'closeCraft') { if (G.craftOpen) { G.craftOpen = false; emit('closeCraft'); } continue; }
    if (a.startsWith('craft:')) { craft(a.slice(6)); continue; }
    if (G.craftOpen) continue;
    if (a === 'lamp') { p.lampOn = !p.lampOn; emit('lamp', { on: p.lampOn }); }
    else if (a === 'sonar' && G.crafted.sonar && p.sonarCd <= 0) {
      p.sonarCd = 5;
      G.sonar = { t: 0, x: p.x, y: p.y, z: p.z };
      emit('sonar');
    } else if (a === 'flare' && p.flares > 0) {
      p.flares--;
      basis(p.yaw, p.pitch);
      G.flares.push({ x: p.x + fwd.x, y: p.y + fwd.y + 0.3, z: p.z + fwd.z, vx: fwd.x * 11 + p.vx, vy: fwd.y * 11 + 2, vz: fwd.z * 11 + p.vz, t: 0, life: 16 });
      emit('flare');
    } else if (a === 'jet' && G.crafted.jet && p.jetCd <= 0 && p.o2 > 3) {
      basis(p.yaw, p.pitch);
      p.vx += fwd.x * 15; p.vy += fwd.y * 15; p.vz += fwd.z * 15;
      p.dashT = 0.5; p.jetCd = 2.6; p.o2 -= 2;
      emit('jet');
    }
  }
}

export function canCraft(r) {
  if (G.crafted[r.id]) return false;
  if (r.need && G.scannedCount < r.need) return false;
  for (const k in r.cost) if ((G.inv[k] || 0) < r.cost[k]) return false;
  return true;
}
export function craft(id) {
  const r = RECIPES[RECIPE_INDEX[id]];
  if (!r || !canCraft(r)) return false;
  for (const k in r.cost) G.inv[k] -= r.cost[k];
  G.crafted[id] = true; G.craftedCount++;
  const p = G.p;
  switch (id) {
    case 'fins': p.thrustMul = 1.22; break;
    case 'tank1': p.o2Max = 90; p.o2 = Math.min(p.o2 + 30, 90); break;
    case 'tank2': p.o2Max = 140; p.o2 = Math.min(p.o2 + 50, 140); break;
    case 'shell1': p.rating = RATINGS[1]; break;
    case 'shell2': p.rating = RATINGS[2]; break;
    case 'shell3': p.rating = RATINGS[3]; break;
    case 'lamp': p.lampLevel = 1; p.lampOn = true; break;
    case 'weave': p.hullMax = 150; p.hull = Math.min(150, p.hull + 50); p.regen = 0.8; break;
    case 'flares': p.flares += 4; break;
    default: break;
  }
  emit('crafted', { id });
  return true;
}

function updatePlayer(dt) {
  const p = G.p;
  if (input.pollTouch) input.pollTouch();
  p.yaw += input.look.x; p.pitch += input.look.y;
  input.look.x = 0; input.look.y = 0;
  p.yaw += input.steer.x * 2.0 * dt;
  p.pitch += input.steer.y * 1.4 * dt;
  p.pitch = clamp(p.pitch, -1.48, 1.48);
  basis(p.yaw, p.pitch);
  const mz = input.move.z, mx = input.move.x, my = input.move.y;
  let ax = fwd.x * mz + right.x * mx, ay = fwd.y * mz + my, az = fwd.z * mz + right.z * mx;
  const al = Math.hypot(ax, ay, az);
  if (al > 1) { ax /= al; ay /= al; az /= al; }
  const thrust = TUNE.thrust * p.thrustMul * (mz < 0 ? 0.6 : 1);
  p.thrusting = Math.min(1, al);
  p.vx += ax * thrust * dt; p.vy += ay * thrust * dt; p.vz += az * thrust * dt;
  p.vy -= 0.22 * dt; // a heavy suit sinks slowly
  // water current and the leviathan's wake
  const cur = eco.currentAt(p.x, p.y, p.z);
  p.vx += cur.x * dt; p.vy += cur.y * dt; p.vz += cur.z * dt;
  const drag = p.dashT > 0 ? 0.6 : TUNE.drag;
  const k = Math.exp(-drag * dt);
  p.vx *= k; p.vy *= k; p.vz *= k;
  p.dashT = Math.max(0, p.dashT - dt);
  p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
  // rock
  const R = 0.85;
  const f = field(p.x, p.y, p.z);
  if (f < R + 0.6) {
    const m = gradient(field, p.x, p.y, p.z, tmpN);
    const d = f / Math.max(m, 0.4);
    if (d < R) {
      const push = R - d;
      p.x += tmpN.x * push; p.y += tmpN.y * push; p.z += tmpN.z * push;
      const vn = p.vx * tmpN.x + p.vy * tmpN.y + p.vz * tmpN.z;
      if (vn < 0) {
        p.vx -= tmpN.x * vn * 1.15; p.vy -= tmpN.y * vn * 1.15; p.vz -= tmpN.z * vn * 1.15;
        if (vn < -5) emit('bump', { v: -vn });
      }
      p.vx *= 0.97; p.vz *= 0.97;
    }
  }
  if (p.y > -1.4) { p.y = -1.4; if (p.vy > 0) p.vy = 0; }
  // soft edge of the world
  const ex = p.x - axisX(-35), ez = (p.z - axisZ(-35)) / Z_SCALE;
  const rho = Math.hypot(ex, ez);
  if (rho > 178) {
    const k2 = (rho - 178) * 0.8 * dt;
    p.vx -= ex / rho * k2 * 8; p.vz -= ez / rho * k2 * 8 * Z_SCALE;
    if (G.tick % 120 === 0) emit('edge');
  }
  p.speed = Math.hypot(p.vx, p.vy, p.vz);
  // body faces where it swims; drifts back toward the view when still
  let ty = p.bodyYaw, tp = 0;
  if (p.speed > 0.8) {
    const hl = Math.hypot(p.vx, p.vz);
    if (hl > 0.3) ty = Math.atan2(-p.vx, -p.vz);
    tp = Math.atan2(p.vy, Math.max(hl, 0.01));
  } else {
    ty = p.yaw; tp = p.pitch * 0.4;
  }
  let dy = ty - p.bodyYaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  const turn = Math.min(1, dt * (p.speed > 0.8 ? 5 : 2));
  p.bodyYaw += dy * turn;
  p.bodyPitch += (clamp(tp, -1.2, 1.2) - p.bodyPitch) * turn;
  p.roll += (clamp(-dy * 1.2, -0.7, 0.7) - p.roll) * Math.min(1, dt * 4);
  p.kick += dt * (1.4 + Math.min(p.speed, 12) * 0.75 + p.thrusting * 2.5);
  p.hurtT = Math.max(0, p.hurtT - dt * 1.5);
  p.reachT = Math.max(0, p.reachT - dt * 2.5);
  p.jetCd = Math.max(0, p.jetCd - dt);
  p.sonarCd = Math.max(0, p.sonarCd - dt);
}

// ---- scanning ----
const cand = { sp: -1, id: -1, x: 0, y: 0, z: 0, score: 1e9 };
function scanRangeFor(sp) { return sp === 10 ? 52 : sp === 99 ? 34 : TUNE.scanRange * (G.crafted.lamp ? 1.2 : 1); }

function updateScan(dt) {
  const p = G.p, sc = G.scan;
  sc.flash = Math.max(0, sc.flash - dt);
  const hx = p.x, hy = p.y + 0.4, hz = p.z;
  // a tap picks the creature nearest the touch on screen
  if (input.tap && G.project) {
    const tp = input.tap; input.tap = null;
    let best = 70 * 70, bs = -1, bi = -1;
    eco.forEachScannable(hx, hy, hz, 60, (sp, id, x, y, z) => {
      const s = G.project(x, y, z);
      if (!s) return;
      const d = (s.x - tp.x) ** 2 + (s.y - tp.y) ** 2;
      if (d < best) { best = d; bs = sp; bi = id; }
    });
    if (bs >= 0) { sc.lockSp = bs; sc.lockId = bi; sc.lockT = 8; emit('lock'); }
  } else input.tap = null;
  sc.lockT = Math.max(0, sc.lockT - dt);
  const want = input.scan || sc.lockT > 0;
  sc.active = want;
  if (!want) { sc.prog = Math.max(0, sc.prog - dt * 2); sc.sp = -1; p.scanArm = Math.max(0, p.scanArm - dt * 3); return; }
  p.scanArm = Math.min(1, p.scanArm + dt * 4);
  // target: the lock if still valid, else the best in the view cone
  let tsp = -1, tid = -1;
  if (sc.lockT > 0 && eco.position(sc.lockSp, sc.lockId, cand)) {
    const d = Math.hypot(cand.x - hx, cand.y - hy, cand.z - hz);
    if (d < scanRangeFor(sc.lockSp) * 3) { tsp = sc.lockSp; tid = sc.lockId; }
  }
  if (tsp < 0) {
    const cf = G.camFwd;
    let best = 1e9;
    eco.forEachScannable(hx, hy, hz, 55, (sp, id, x, y, z) => {
      const dx = x - G.camPos.x, dy = y - G.camPos.y, dz = z - G.camPos.z;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const c = (dx * cf.x + dy * cf.y + dz * cf.z) / dl;
      if (c < 0.86) return;
      const dp = Math.hypot(x - hx, y - hy, z - hz);
      if (dp > scanRangeFor(sp) * 1.6) return;
      const score = (1 - c) * 60 + dp * 0.4 + (G.scanned[sp] ? 30 : 0);
      if (score < best) { best = score; tsp = sp; tid = id; }
    });
  }
  if (tsp < 0) { sc.sp = -1; sc.prog = Math.max(0, sc.prog - dt); return; }
  if (tsp !== sc.sp || tid !== sc.id) { sc.prog = 0; sc.sp = tsp; sc.id = tid; }
  eco.position(tsp, tid, cand);
  sc.x = cand.x; sc.y = cand.y; sc.z = cand.z;
  const dist = Math.hypot(cand.x - hx, cand.y - hy, cand.z - hz);
  sc.inRange = dist < scanRangeFor(tsp);
  if (G.scanned[tsp]) { sc.prog = 1; return; }
  if (!sc.inRange) { sc.prog = Math.max(0, sc.prog - dt * 0.3); return; }
  const spec = tsp === 99 ? { scan: 2 } : SPECIES[tsp];
  sc.prog += dt / spec.scan;
  if (G.tick % 9 === 0) emit('scanTick', { prog: sc.prog });
  if (sc.prog >= 1) {
    sc.prog = 1; sc.flash = 1.2;
    if (tsp !== 99) {
      G.scanned[tsp] = true; G.scannedCount++;
      eco.onScanned(tsp, tid);
      emit('species', { sp: tsp });
    }
    sc.lockT = 0;
  }
}

// ---- gathering ----
function updateGather(dt) {
  const p = G.p;
  for (const n of W.nodes) {
    if (!n.alive) {
      n.t -= dt;
      if (n.t <= 0) n.alive = true;
      continue;
    }
    const dx = n.x - p.x, dy = n.y - p.y, dz = n.z - p.z;
    if (dx * dx + dy * dy + dz * dz < 2.8 * 2.8) {
      n.alive = false; n.t = 150;
      G.inv[n.type]++;
      p.reachT = 1;
      emit('pickup', { mat: n.type, x: n.x, y: n.y, z: n.z });
    }
  }
}

// ---- air, pressure, hull ----
function updateBody(dt) {
  const p = G.p;
  let breathing = false, atWreck = false;
  for (const a of W.air) {
    if (a.kind === 'pod') {
      if (a.cd > 0) { a.cd -= dt; continue; }
      const d = Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z);
      if (d < a.r + 0.6) { p.o2 = Math.min(p.o2Max, p.o2 + a.amount); a.cd = 45; emit('pod', { x: a.x, y: a.y, z: a.z }); }
      continue;
    }
    if (a.kind === 'wreck') {
      if (Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z) < a.r) { breathing = true; atWreck = true; }
      continue;
    }
    const dx = a.x - p.x, dz = a.z - p.z, up = p.y - a.y;
    if (up > -1.5 && up < a.h && dx * dx + dz * dz < a.r * a.r) breathing = true;
  }
  if (breathing) {
    if (!p.inAir) { emit('air'); G.stats.airStops++; }
    p.inAir = true;
    p.o2 = Math.min(p.o2Max, p.o2 + 32 * dt);
  } else {
    p.inAir = false;
    const exert = 1 + p.thrusting * 0.18 + (p.dashT > 0 ? 1 : 0);
    p.o2 -= dt * exert;
  }
  if (atWreck) p.hull = Math.min(p.hullMax, p.hull + 14 * dt);
  else if (p.regen > 0 && G.time - p.lastHurt > 4) p.hull = Math.min(p.hullMax, p.hull + p.regen * dt);
  // pressure
  G.warn = '';
  if (p.y < p.rating) {
    const ex = p.rating - p.y;
    p.hull -= (3 + ex * 0.6) * dt;
    p.lastHurt = G.time;
    p.hurtT = Math.max(p.hurtT, 0.35);
    G.warn = 'crush';
    if (G.tick % 40 === 0) emit('creak', { hard: true });
  } else if (p.y < p.rating + 7) {
    G.warn = 'limit';
    if (G.tick % 90 === 0) emit('creak', { hard: false });
  }
  if (p.o2 < p.o2Max * 0.25 && !breathing) {
    if (!G.warn) G.warn = 'air';
    if (G.tick % 60 === 0) emit('lowAir');
  }
  const m = metres(p.y);
  if (m > G.maxDepthM) G.maxDepthM = m;
  const z = zoneAt(p.y);
  if (z !== G.zone) { G.zone = z; emit('zone', { zone: z }); }
  if (p.o2 <= 0) { p.o2 = 0; endGame(false, 'air'); }
  else if (p.hull <= 0) { p.hull = 0; endGame(false, G.warn === 'crush' ? 'crush' : 'hull'); }
}

function updateFlares(dt) {
  for (let i = G.flares.length - 1; i >= 0; i--) {
    const f = G.flares[i];
    f.t += dt;
    f.vx *= Math.exp(-2 * dt); f.vz *= Math.exp(-2 * dt); f.vy = f.vy * Math.exp(-2 * dt) - 0.6 * dt;
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    if (field(f.x, f.y, f.z) < 0.3) { f.vx = f.vy = f.vz = 0; f.y += 0.05; }
    if (f.t > f.life) G.flares.splice(i, 1);
  }
  if (G.sonar) { G.sonar.t += dt; if (G.sonar.t > 12) G.sonar = null; }
}

function checkLantern() {
  const p = G.p;
  const d = Math.hypot(p.x - LANTERN.x, p.y - LANTERN.y, p.z - LANTERN.z);
  if (d < 12 && !G.ending) {
    G.ending = { t: 0, x: p.x, y: p.y, z: p.z };
    emit('ending');
  }
}

function endGame(win, cause) {
  if (G.phase !== 'play') return;
  G.phase = 'over'; G.over = true; G.win = win; G.cause = cause;
  const depthPart = Math.round(G.maxDepthM / 5);
  G.score = G.scannedCount * 150 + G.craftedCount * 100 + depthPart + (win ? 2500 + Math.max(0, Math.round((600 - G.playTime) * 4)) : 0);
  G.best = Math.max(store.get('hadal.best', 0), G.score);
  store.set('hadal.best', G.best);
  emit(win ? 'win' : 'lose', { cause });
}

export function tick() {
  const dt = DT;
  G.tick++;
  G.time += dt;
  if (G.phase !== 'play') {
    eco.update(dt, G);
    input.actions.length = 0;
    return;
  }
  handleActions();
  if (G.craftOpen) return; // the world holds still while you build
  G.playTime += dt;
  if (G.ending) {
    G.ending.t += dt;
    const p = G.p;
    // drift gently toward the light
    const dx = LANTERN.x - p.x, dy = LANTERN.y + 3 - p.y, dz = LANTERN.z - p.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = d > 7 ? 2.2 : 0;
    p.vx += (dx / d * sp - p.vx) * dt * 1.5; p.vy += (dy / d * sp - p.vy) * dt * 1.5; p.vz += (dz / d * sp - p.vz) * dt * 1.5;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.o2 = Math.min(p.o2Max, p.o2 + 20 * dt);
    p.kick += dt * 1.5;
    p.bodyYaw += ((Math.atan2(-dx, -dz)) - p.bodyYaw) * 0;
    eco.update(dt, G);
    if (G.ending.t > 15) endGame(true, 'light');
    return;
  }
  updatePlayer(dt);
  updateScan(dt);
  updateGather(dt);
  updateBody(dt);
  updateFlares(dt);
  eco.update(dt, G);
  checkLantern();
  // threat level for the music
  G.threat += (eco.threatTo(G.p) - G.threat) * Math.min(1, dt * 2);
}
