// The built in player. It only touches the input layer: stick, look, buttons and puzzle taps.
import { input, press, uiAction } from './input.js';
import { G, clamp, angDiff, rng } from './state.js';
import { P } from './player.js';
import { H } from './hunter.js';
import { ITEMS, HIDES, SAFE_ORDER } from './layout.js';
import { findPath, navOpts, solidCell, ci, inGrid, kind, idx, doors, doorOf, roomAt, lineClear, wallsCrossed } from './world.js';
import { currentTarget, pickTarget, solveBreakerPlan, viewDir } from './interact.js';

export const B = {
  on: false, goal: null, path: [], pi: 0, repath: 0, wait: 0, stuck: 0, lastX: 0, lastZ: 0,
  hide: null, hiddenFor: 0, uiT: 0, plan: null, ending: 'storm', useCool: 0, doorWait: 0, lookAt: null,
  flee: 0, mode: 'walk', idle: 0,
};

const item = (id) => ITEMS.find(i => i.id === id);
const standCache = {};

function standPoint(t) {
  const key = t.id || t.x + ',' + t.z;
  if (standCache[key]) return standCache[key];
  const x = t.x, z = t.z, room = roomAt(x, z);
  let best = null, bestD = 1e9;
  // things on walls: stand in front of them
  const face = t.ref && t.ref.face !== undefined ? t.ref.face * Math.PI / 180 : null;
  if (face !== null) {
    for (let r = 1.0; r <= 1.8; r += 0.2) {
      const px = x + Math.sin(face) * r, pz = z + Math.cos(face) * r;
      if (clearSpot(px, pz)) { standCache[key] = [px, pz]; return standCache[key]; }
    }
  }
  for (let r = 0.55; r <= 1.5; r += 0.15) {
    for (let a = 0; a < 24; a++) {
      const ang = a / 24 * Math.PI * 2;
      const px = x + Math.cos(ang) * r, pz = z + Math.sin(ang) * r;
      if (!clearSpot(px, pz)) continue;
      if (room >= 0 && roomAt(px, pz) !== room) continue;
      if (wallsCrossed(px, pz, x, z) > 0) continue;
      const d = r;
      if (d < bestD) { bestD = d; best = [px, pz]; }
    }
    if (best) break;
  }
  standCache[key] = best || [x, z];
  return standCache[key];
}

function clearSpot(x, z) {
  const r = 0.34;
  for (let j = ci(z - r); j <= ci(z + r); j++) for (let i = ci(x - r); i <= ci(x + r); i++) {
    if (!solidCell(i, j, false)) continue;
    const nx = Math.max(i * 0.25, Math.min(x, i * 0.25 + 0.25)), nz = Math.max(j * 0.25, Math.min(z, j * 0.25 + 0.25));
    if (Math.hypot(x - nx, z - nz) < r) return false;
  }
  return true;
}

function targetFor(it) {
  return { id: it.id, x: it.p[0], y: it.p[1], z: it.p[2], kind: it.kind, ref: it };
}

function exitWatched() { return H.state !== 'waltz' && Math.hypot(H.x - 25, H.z - 2) < 10; }

function chooseGoal() {
  const k = G.keys;
  const front = doors.find(d => d.id === 'front');
  if (!k.has('suite7')) return targetFor(item('k_suite7'));
  if (!k.has('manager')) return targetFor(item('k_manager'));
  if (!G.clocksSeen[1]) return targetFor(item('c_gull'));
  if (!G.clocksSeen[3]) return targetFor(item('c_wave'));
  if (!G.clocksSeen[0]) return targetFor(item('c_shell'));
  if (!k.has('staff')) return targetFor(item('k_staff'));
  if (!G.clocksSeen[2]) return targetFor(item('c_anchor'));
  if (!G.safeEmpty) return targetFor(item('safe'));
  if (!G.breakerSolved) return targetFor(item('breaker'));
  if (B.ending === 'waltz') {
    if (!k.has('ballroom')) return targetFor(item('k_ballroom'));
    if (!G.radiogramOn) return targetFor(item('radiogram'));
    const h = HIDES.find(x => x.id === 'h_ball');
    return { id: 'hide:h_ball', x: h.at[0], y: 1.2, z: h.at[1], kind: 'hide', ref: h };
  }
  if (!G.chainOff) return { id: 'front', x: front.x, y: 1.15, z: front.z + 0.1, kind: 'door', ref: front };
  if (G.shutter < 1 && !G.shutterRunning) return targetFor(item('shutter'));
  // the chain is off and the motor is grinding: race it, waiting by the doors unless it is already close
  if (G.shutterRunning && G.chainOff && Math.hypot(H.x - 25, H.z - 2) > 9 && !(B.goal && B.goal.kind === 'hide' && P.hidden))
    return { id: 'wait:doors', x: 23.6, y: 1.2, z: 2.6, kind: 'wait' };
  // the way is open and the door is close: commit, do not turn back
  if (G.shutter >= 1 && G.chainOff && Math.hypot(P.x - front.x, P.z - front.z) < 9 && Math.hypot(H.x - front.x, H.z - front.z) > 3)
    return { id: 'front', x: front.x, y: 1.15, z: front.z + 0.1, kind: 'door', ref: front };
  if (G.shutter < 1 || exitWatched()) {
    // the motor calls it to the doors: wait it out in the front office wardrobe, a room away,
    // or behind the desk if it is standing between you and the office
    const o = HIDES.find(x => x.id === 'h_office');
    if (Math.hypot(H.x - o.at[0], H.z - o.at[1]) > 6 || (B.goal && B.goal.id === 'hide:h_office' && P.hidden))
      return { id: 'hide:h_office', x: o.at[0], y: 1.2, z: o.at[1], kind: 'hide', ref: o, waitExit: true };
    const h = HIDES.find(x => x.id === 'h_lobby');
    return { id: 'hide:h_lobby', x: h.at[0], y: 1.2, z: h.at[1], kind: 'hide', ref: h, waitExit: true };
  }
  return { id: 'front', x: front.x, y: 1.15, z: front.z + 0.1, kind: 'door', ref: front };
}

export function setBot(on) {
  B.on = !!on; input.botOn = B.on;
  B.goal = null; B.path.length = 0; B.hide = null; B.dodge = null; B.blockedT = 0;
  if (B.on) B.ending = Math.random() < 0.5 ? 'storm' : 'waltz';
}

function steer(tx, tz, mode) {
  const dx = tx - P.x, dz = tz - P.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) return;
  const want = Math.atan2(-dx, -dz);
  const diff = angDiff(P.yaw, want);
  turnTo(want, 3.2);
  // walk forward, sidestep a little while turning hard
  const fwd = Math.cos(diff), side = Math.sin(diff);
  input.moveY = clamp(fwd * 1.2, -1, 1);
  input.moveX = clamp(-side * 1.2, -1, 1);
  input.creep = mode === 'creep'; input.run = mode === 'run';
}

const TICK = 1 / 60;
function turnTo(yaw, rate) {
  const diff = angDiff(P.yaw, yaw);
  input.lookDX += clamp(diff, -rate * TICK, rate * TICK) * (Math.abs(diff) < 0.4 ? 0.6 + Math.abs(diff) : 1);
}
function pitchTo(p, rate) {
  const diff = p - P.pitch;
  input.lookDY += clamp(diff, -rate * TICK, rate * TICK);
}

function faceTarget(t) {
  const dx = t.x - P.camX, dz = t.z - P.camZ, dy = (t.y || 1.2) - P.camY;
  const yaw = Math.atan2(-dx, -dz);
  turnTo(yaw, 4.5);
  pitchTo(Math.atan2(dy, Math.hypot(dx, dz)), 3);
  return Math.abs(angDiff(P.yaw, yaw)) < 0.12;
}

function threatLevel() {
  if (H.state === 'waltz' || H.state === 'caught') return 0;
  const near = H.dist;
  if ((H.state === 'go' || H.state === 'turn') && Math.hypot(H.tx - P.x, H.tz - P.z) < 5.5 && near < 13) return 2;
  if (H.state === 'search' && near < 5) return 2;
  if (H.state === 'go' && near < 7) return 2;
  if (near < 9.5 * G.sensitivity || (H.state !== 'still' && near < 15)) return 1;
  return 0;
}

function segDist(ax, az, bx, bz, px, pz) {
  const sx = bx - ax, sz = bz - az, L2 = sx * sx + sz * sz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * sx + (pz - az) * sz) / L2));
  return Math.hypot(ax + sx * t - px, az + sz * t - pz);
}

// a spot a few metres from where it is heading, away from the line it walks
function dodgeSpot() {
  const tx = H.state === 'search' ? H.x : H.tx, tz = H.state === 'search' ? H.z : H.tz;
  let best = null, bs = -1e9;
  for (let k = 0; k < 16; k++) {
    const a = k / 16 * Math.PI * 2;
    for (const r of [1.6, 2.4, 3.2]) {
      const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
      if (!clearSpot(x, z) || !lineClear(P.x, P.z, x, z, 0.3, false)) continue;
      const dT = Math.hypot(x - tx, z - tz), dH = Math.hypot(x - H.x, z - H.z);
      // distance from the way it will walk
      let off = 1e9, px = H.x, pz = H.z;
      for (let m = H.pi; m < H.path.length; m++) { const q = H.path[m]; off = Math.min(off, segDist(px, pz, q[0], q[1], x, z)); px = q[0]; pz = q[1]; }
      off = Math.min(off, segDist(px, pz, tx, tz, x, z));
      const score = Math.min(dT, 3.5) * 2 + Math.min(off, 3) * 2.5 + Math.min(dH, 6) * 0.5 - r * 0.6;
      if (score > bs) { bs = score; best = { x, z }; }
    }
  }
  if (!best) best = { x: P.x, z: P.z };
  best.t = 6; best.done = false;
  return best;
}

function nearestHide() {
  let best = null, bd = 1e9;
  for (const h of HIDES) {
    const d = Math.hypot(h.at[0] - P.x, h.at[1] - P.z);
    if (d > 8) continue;
    // not toward the hunter
    const hd = Math.hypot(h.at[0] - H.x, h.at[1] - H.z);
    if (hd < 2.5 || hd < d * 0.8) continue;
    if (roomAt(h.at[0], h.at[1]) !== P.room && d > 5) continue;
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

function planPath(tx, tz) {
  navOpts.keys = G.keys;
  navOpts.avoid = H.state !== 'waltz' ? { x: H.x, z: H.z, r: 2.6 } : null;
  const ok = findPath(P.x, P.z, tx, tz, B.path);
  navOpts.keys = null; navOpts.avoid = null;
  B.pi = 0;
  return ok;
}

export function botTick(dt) {
  if (!B.on) return;
  input.moveX = 0; input.moveY = 0; input.run = false; input.creep = false; input.breath = false;
  if (G.phase !== 'play' || P.caughtT > 0) return;
  B.useCool -= dt;

  // puzzles
  if (G.ui) { puzzle(dt); return; }

  // hidden: hold breath when it is close, come out when it has gone quiet
  if (P.hidden) {
    B.hiddenFor += dt;
    if (P.hideDir !== 0) return;
    const close = H.dist < 3.6 && H.state !== 'still' || H.dist < 2.4;
    input.breath = close && P.air > 0.06;
    const calm = (H.state === 'still' && H.dist > 4.5 && B.hiddenFor > 2.5) || (H.dist > 12 && B.hiddenFor > 1.5) || H.state === 'waltz';
    const waltzWait = B.goal && B.goal.kind === 'hide' && (G.radiogramOn || (B.goal.waitExit && (G.shutter < 1 || exitWatched()) && B.hiddenFor < 70));
    if (calm && !waltzWait && B.useCool <= 0 && P.air > 0.5) { press('use'); B.useCool = 1; B.hide = null; }
    return;
  }
  B.hiddenFor = 0;

  const threat = threatLevel();
  // it is listening right next to you: do not move, do not breathe
  if (H.dist < 4.8 && (H.state === 'search' || H.state === 'turn' || (H.state === 'still' && H.dist < 3))) {
    B.freezeT = (B.freezeT || 0) + dt;
    input.breath = P.air > 0.08;
    // it has gone still beside you and will not move: creep away while it listens elsewhere
    if (H.state === 'still' && B.freezeT > 4 && P.air > 0.3) {
      const ax = P.x - H.x, az = P.z - H.z, l = Math.hypot(ax, az) || 1;
      for (const turn of [0, 0.8, -0.8, 1.6, -1.6]) {
        const c = Math.cos(turn), sn = Math.sin(turn);
        const dx = (ax * c - az * sn) / l, dz = (ax * sn + az * c) / l;
        if (lineClear(P.x, P.z, P.x + dx * 2, P.z + dz * 2, 0.3, false)) { input.breath = false; steer(P.x + dx * 2, P.z + dz * 2, 'creep'); return; }
      }
    }
    // it is about to walk into you: ease back out of its way, breath held
    if (H.dist < 2.3 && H.state === 'search') {
      const ax = P.x - H.x, az = P.z - H.z, l = Math.hypot(ax, az) || 1;
      for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
        const c = Math.cos(turn), sn = Math.sin(turn);
        const dx = (ax * c - az * sn) / l, dz = (ax * sn + az * c) / l;
        if (lineClear(P.x, P.z, P.x + dx * 1.5, P.z + dz * 1.5, 0.3, false)) { steer(P.x + dx * 1.5, P.z + dz * 1.5, 'creep'); B.dodge = null; return; }
      }
    }
    faceTarget({ x: H.x, y: 1.8, z: H.z });
    B.dodge = null;
    return;
  }
  B.freezeT = 0;
  // decide to hide
  if (threat === 2 && !B.hide && !B.dodge && !(B.goal && B.goal.kind === 'hide')) {
    const h = nearestHide();
    if (h) { B.hide = h; planPath(h.at[0], h.at[1]); }
    else B.dodge = dodgeSpot();
  }
  // step quietly out of its way, then freeze
  if (B.dodge) {
    B.dodge.t -= dt;
    const dd = Math.hypot(B.dodge.x - P.x, B.dodge.z - P.z);
    if (B.dodge.t <= 0 || threat === 0) B.dodge = null;
    else {
      if (dd > 0.3 && !B.dodge.done) { steer(B.dodge.x, B.dodge.z, 'creep'); }
      else { B.dodge.done = true; faceTarget({ x: H.x, y: 1.5, z: H.z }); }
      return;
    }
  }
  if (B.hide && threat === 0 && H.state === 'still') B.hide = null;

  let mode = 'walk';
  if (threat >= 1) mode = 'creep';
  if (G.thunderMask > 0.5 && threat < 2) mode = 'walk';
  if (H.rush && H.dist < 7 && H.state === 'go') mode = 'run';
  if (G.shutterRunning && !G.chainOff) mode = 'walk';
  if (G.shutter >= 1 && G.chainOff && ((H.rush && H.state === 'go') || H.dist > 28 || Math.hypot(P.x - 25, P.z - 1) < 9)) mode = 'run';

  // the target we are working toward
  let tgt;
  if (B.hide) tgt = { id: 'hide:' + B.hide.id, x: (B.hide.at[0] + B.hide.eye[0]) / 2, y: 1.2, z: (B.hide.at[1] + B.hide.eye[2]) / 2, kind: 'hide', ref: B.hide, sx: B.hide.at[0], sz: B.hide.at[1] };
  else tgt = chooseGoal();
  if (!B.goal || B.goal.id !== tgt.id) {
    B.goal = tgt; B.path.length = 0; B.repath = 0;
  }
  const g = B.goal;
  const sp = g.sx !== undefined ? [g.sx, g.sz] : g.kind === 'wait' ? [g.x, g.z] : standPoint(g);


  // close enough to use it?
  const dGoal = Math.hypot(sp[0] - P.x, sp[1] - P.z);
  const reach = Math.hypot(g.x - P.camX, g.z - P.camZ);
  if (g.kind === 'wait') {
    if (dGoal > 0.6) { follow(sp, mode, dt); } else faceTarget({ x: 25, y: 4, z: 12 });
    return;
  }
  if (dGoal < 0.45 || (reach < 1.5 && dGoal < 1.2)) {
    const facing = faceTarget(g);
    pickTarget();
    const cur = currentTarget();
    const match = cur && (cur.ref === g.ref || (g.kind === 'hide' && cur.type === 'hide' && cur.ref === g.ref));
    if (match && B.useCool <= 0) {
      if (g.kind === 'hide' && g.ref.id === 'h_ball' && !G.radiogramOn) return;
      input.creep = mode === 'creep';
      press('use'); B.useCool = 0.6;
    } else if (facing && !match) {
      B.wait += dt;
      if (B.wait > 1.5) { pitchTo(P.pitch - 0.3, 2); B.wait = 0; }
    }
    return;
  }
  // it is standing in our way: wait, it cannot hear us standing still
  if (H.state === 'still' && pathBlocked()) {
    B.blockedT = (B.blockedT || 0) + dt;
    // replan around it now and then; after a long wait, creep past anyway
    if (B.blockedT % 3 < dt) B.path.length = 0;
    if (B.blockedT < 14) {
      faceTarget({ x: H.x, y: 1.6, z: H.z });
      if (B.path.length) return;
      follow(sp, 'creep', dt); return;
    }
    follow(sp, 'creep', dt); return;
  }
  B.blockedT = 0;
  follow(sp, mode, dt);
}

function pathBlocked() {
  if (H.dist > 9) return false;
  let px = P.x, pz = P.z, budget = 7;
  for (let k = B.pi; k < B.path.length && budget > 0; k++) {
    const [qx, qz] = B.path[k];
    const sx = qx - px, sz = qz - pz, L = Math.hypot(sx, sz) || 1;
    const t = Math.max(0, Math.min(1, ((H.x - px) * sx + (H.z - pz) * sz) / (L * L)));
    const d = Math.hypot(px + sx * t - H.x, pz + sz * t - H.z);
    if (d < 2.4) return true;
    budget -= L; px = qx; pz = qz;
  }
  return false;
}

function follow(sp, mode, dt) {
  B.repath -= dt;
  if (!B.path.length || B.repath <= 0 || B.pi >= B.path.length) {
    if (!planPath(sp[0], sp[1])) { B.path = [[sp[0], sp[1]]]; B.pi = 0; }
    B.repath = 2.5;
  }
  let wp = B.path[B.pi];
  if (!wp) return;
  if (Math.hypot(wp[0] - P.x, wp[1] - P.z) < 0.35) { B.pi++; wp = B.path[B.pi]; if (!wp) return; }
  // a closed door in the way
  const dx = wp[0] - P.x, dz = wp[1] - P.z, d = Math.hypot(dx, dz) || 1;
  let found = null;
  for (const look of [0.3, 0.55, 0.8, 1.05]) {
    for (const lat of [0, 0.25, -0.25]) {
      const ax = P.x + dx / d * Math.min(look, d + 0.3) - dz / d * lat, az = P.z + dz / d * Math.min(look, d + 0.3) + dx / d * lat;
      const i = ci(ax), j = ci(az);
      if (inGrid(i, j) && kind[idx(i, j)] === 2) { found = doors[doorOf[idx(i, j)]]; break; }
    }
    if (found) break;
  }
  {
    // only a door we are actually going through
    if (found) {
      const sa = found.dir === 'x' ? P.x - found.x : P.z - found.z;
      const sb = found.dir === 'x' ? wp[0] - found.x : wp[1] - found.z;
      const inside = Math.abs(sa) < 0.2;
      if (!(sa * sb < 0 || inside)) found = null;
    }
    if (found) {
      const door = found;
      if (door.open < 0.6 && door.target < 0.5 || door.locked) {
        const faced = faceTarget({ x: door.x, y: 1.15, z: door.z });
        pickTarget();
        const cur = currentTarget();
        if (faced && cur && cur.ref === door && B.useCool <= 0) { input.creep = mode === 'creep'; press('use'); B.useCool = 0.7; }
        else if (!cur || cur.ref !== door) { input.moveY = 0.3; }
        return;
      }
      if (door.open < 0.6) return; // opening
    }
  }
  steer(wp[0], wp[1], mode);
  // look a little down the corridor, not at the floor
  pitchTo(-0.05, 1.5);
  // stuck?
  const moved = Math.hypot(P.x - B.lastX, P.z - B.lastZ);
  if (moved < 0.01) B.stuck += dt; else B.stuck = Math.max(0, B.stuck - dt);
  B.lastX = P.x; B.lastZ = P.z;
  if (B.stuck > 1.2) { B.stuck = 0; B.path.length = 0; input.moveX = rng() < 0.5 ? 1 : -1; }
}

function puzzle(dt) {
  B.uiT += dt;
  if (B.uiT < 0.25) return;
  if (G.ui === 'safe') {
    if (G.safeOpen) return;
    for (let i = 0; i < 4; i++) {
      const want = G.clockHours[SAFE_ORDER[i]];
      if (G.dials[i] !== want) {
        const up = ((want - G.dials[i]) + 12) % 12;
        uiAction('dial:' + i + ':' + (up <= 6 ? 1 : -1));
        B.uiT = 0.1;
        return;
      }
    }
    return;
  }
  if (G.ui === 'breaker') {
    if (G.breakerSolved) return;
    if (!B.plan || !B.plan.length) B.plan = solveBreakerPlan();
    if (B.uiT > 1.1 && B.plan.length) { uiAction('lever:' + B.plan.shift()); B.uiT = 0; }
    return;
  }
  if (B.uiT > 1.4) { uiAction('close'); B.uiT = 0; }
}
