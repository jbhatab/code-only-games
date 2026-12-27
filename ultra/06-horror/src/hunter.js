// The thing in the hotel. It is blind. It stands still until it hears something, walks to where it
// thinks the sound came from, clicks and listens, and goes still again.
import { G, noises, rng, clamp, angDiff, say } from './state.js';
import { soundPath, findPath, ci, inGrid, kind, doorOf, doors, idx, roomAt, collideCircle } from './world.js';
import { HUNTER_START, HIDES } from './layout.js';
import { P } from './player.js';
import { setDoor } from './doors.js';
import * as sfx from './audio.js';

export const H = {
  x: 0, z: 0, yaw: 0, state: 'still', st: 0, dur: 0,
  tx: 0, tz: 0, path: [], pi: 0, speed: 0, vel: 0, rush: false,
  heardX: 0, heardZ: 0, heardT: -99, margin: 0,
  clickT: 3, stepAcc: 0, phase: 0, head: 0, headTarget: 0, twitch: 0,
  breathHeard: 0, repathT: 0, door: null, wanderT: 0,
  script: null, waltz: 0, lastSeenByPlayer: -99, dist: 99, foundT: 0,
  aware: 0, alertLevel: 0, stillT: 0,
};
const tmp = { d: 0, vx: 0, vz: 0, walls: 0, doors: 0 };
const RAD = 0.32;

export function resetHunter() {
  H.x = HUNTER_START[0]; H.z = HUNTER_START[1]; H.yaw = Math.PI * 0.7; H.reachNear = 0;
  setState('still'); H.path.length = 0; H.speed = 0; H.vel = 0; H.script = null; H.waltz = 0;
  H.heardT = -99; H.clickT = 4 + rng() * 4; H.breathHeard = 0; H.door = null; H.foundT = 0;
  H.aware = 0;
}

function setState(s, dur) { H.state = s; H.st = 0; H.dur = dur || 0; if (s !== 'still') H.stillT = 0; H.vel = 0; }

function stateSens() {
  switch (H.state) {
    case 'search': return 1.35;
    case 'go': return 1.15;
    case 'turn': return 1.2;
    default: return 1.0;
  }
}

export function hunterPlace(x, z, yaw) { H.x = x; H.z = z; if (yaw !== undefined) H.yaw = yaw; H.path.length = 0; setState('still'); }
export function hunterScript(points, speed, onDone) { H.script = { points, i: 0, speed, onDone }; setState('script'); }
export function hunterGoTo(x, z, rush) { hearAt(x, z, 0.9, rush, true); }

function hearAt(x, z, margin, rush, exact) {
  const err = exact ? 0.2 : 0.35 + 3.0 * (1 - margin) * (1 - margin);
  const a = rng() * Math.PI * 2, r = rng() * err;
  H.tx = x + Math.cos(a) * r; H.tz = z + Math.sin(a) * r;
  H.heardX = x; H.heardZ = z; H.heardT = G.time; H.margin = margin;
  H.rush = rush;
  H.headTarget = Math.atan2(-(x - H.x), -(z - H.z));
  if (H.state === 'still') {
    setState('turn', 0.45 + 0.55 * (1 - margin));
    sfx.hunterNotice(H.x, H.z, margin);
  } else if (H.state === 'search' || H.state === 'go' || H.state === 'turn') {
    if (H.state === 'search') { setState('turn', 0.25); }
    H.repathT = 0;
  }
  H.alertLevel = Math.min(1, H.alertLevel + 0.35 + margin * 0.5);
}

function listen() {
  let best = null, bestScore = 0, bestMargin = 0;
  for (let k = 0; k < noises.length; k++) {
    const n = noises[k];
    if (n.src === 'hunter') continue;
    soundPath(n.x, n.z, H.x, H.z, tmp);
    const reach = n.r * G.sensitivity * stateSens();
    if (tmp.d < reach) {
      const margin = 1 - tmp.d / reach;
      const score = margin * Math.sqrt(n.r);
      if (score > bestScore) { bestScore = score; best = n; bestMargin = margin; }
    }
  }
  noises.length = 0;
  if (best) {
    const rush = bestMargin > 0.55 || best.r >= 15 || (G.time - H.heardT < 4 && bestMargin > 0.3);
    hearAt(best.x, best.z, bestMargin, rush, best.label === 'music');
    best.heard = true;
    G.heardCount = (G.heardCount || 0) + 1; if (best.src === 'player') G.heardPlayer = (G.heardPlayer || 0) + 1;
    return best;
  }
  return null;
}

export function updateHunter(dt) {
  if (G.phase !== 'play') { noises.length = 0; return; }
  H.st += dt;
  H.alertLevel = Math.max(0, H.alertLevel - dt * 0.05);
  const scriptOrWaltz = H.state === 'script' || H.state === 'waltz' || H.state === 'found' || H.state === 'caught';
  if (!scriptOrWaltz) listen(); else noises.length = 0;

  H.dist = Math.hypot(P.x - H.x, P.z - H.z);

  switch (H.state) {
    case 'still': {
      H.speed = 0; H.vel = 0; H.stillT += dt;
      H.clickT -= dt;
      if (H.clickT <= 0) { H.clickT = 5 + rng() * 9; sfx.hunterClick(H.x, H.z, 1 + (rng() * 3 | 0)); H.twitch = 1; }
      break;
    }
    case 'turn': {
      H.speed = 0;
      const want = Math.atan2(-(H.tx - H.x), -(H.tz - H.z));
      H.yaw += clamp(angDiff(H.yaw, want), -dt * 3, dt * 3);
      if (H.st >= H.dur) { plan(); }
      break;
    }
    case 'go': {
      H.repathT -= dt;
      if (H.repathT <= 0 && Math.hypot(H.tx - H.heardX, H.tz - H.heardZ) < 50) {
        const last = H.path.length ? H.path[H.path.length - 1] : null;
        if (!last || Math.hypot(last[0] - H.tx, last[1] - H.tz) > 1.2) plan(true);
        H.repathT = 0.5;
      }
      const sp = H.rush ? 2.75 * (0.9 + 0.1 * G.sensitivity) : 1.25;
      if (follow(dt, sp)) { setState('search', 5 + rng() * 4); H.wanderT = 1.2; sfx.hunterClick(H.x, H.z, 4); }
      H.clickT -= dt;
      if (H.clickT <= 0) { H.clickT = H.rush ? 1.2 + rng() : 2.5 + rng() * 3; sfx.hunterClick(H.x, H.z, H.rush ? 3 : 1); }
      break;
    }
    case 'search': {
      H.clickT -= dt;
      if (H.clickT <= 0) { H.clickT = 1.1 + rng() * 1.4; sfx.hunterClick(H.x, H.z, 2 + (rng() * 4 | 0)); H.twitch = 1; }
      H.wanderT -= dt;
      if (H.path.length && H.pi < H.path.length) { follow(dt, 0.55); }
      else {
        H.speed = 0;
        H.yaw += Math.sin(H.st * 1.3) * dt * 0.9;
        if (H.wanderT <= 0) {
          H.wanderT = 2 + rng() * 1.5;
          const a = rng() * Math.PI * 2, r = 1 + rng() * 2;
          const wx = H.heardX + Math.cos(a) * r, wz = H.heardZ + Math.sin(a) * r;
          if (findPath(H.x, H.z, wx, wz, H.path) && H.path.length < 8) H.pi = 0; else H.path.length = 0;
        }
      }
      if (H.st >= H.dur) { setState('still'); H.path.length = 0; H.clickT = 3 + rng() * 4; sfx.hunterSettle(H.x, H.z); }
      break;
    }
    case 'script': {
      const s = H.script;
      if (!s) { setState('still'); break; }
      const p = s.points[s.i];
      const dx = p[0] - H.x, dz = p[1] - H.z, d = Math.hypot(dx, dz);
      if (d < 0.25) { s.i++; if (s.i >= s.points.length) { H.script = null; setState('still'); if (s.onDone) s.onDone(); } break; }
      moveToward(dx / d, dz / d, s.speed, dt);
      H.clickT -= dt;
      if (H.clickT <= 0) { H.clickT = 2 + rng() * 2; sfx.hunterClick(H.x, H.z, 2); }
      break;
    }
    case 'waltz': {
      H.speed = 0; H.waltz += dt;
      H.yaw += dt * 0.6;
      break;
    }
    case 'found': {
      H.speed = 0;
      if (H.st > 1.3) { caught(); }
      break;
    }
    case 'caught': {
      // it comes the last step to you, face first
      H.speed = 0;
      const dx = P.camX - H.x, dz = P.camZ - H.z, d = Math.hypot(dx, dz);
      if (H.st > 0.2 && d > 1.04) { const m = Math.min(d - 1.04, dt * 1.7); H.x += dx / d * m; H.z += dz / d * m; }
      H.yaw = Math.atan2(-dx, -dz);
      break;
    }
  }

  // the waltz: music pulls it to the radiogram, then it stays
  if (G.radiogramOn && H.state !== 'waltz' && H.state !== 'caught' && H.state !== 'found') {
    const rx = 21.6, rz = 21.5;
    if (Math.hypot(H.x - rx, H.z - rz) < 2.2) { setState('waltz'); H.path.length = 0; sfx.hunterNotice(H.x, H.z, 1); }
  }

  // catching
  if (H.state !== 'caught' && H.state !== 'found' && H.state !== 'waltz' && H.state !== 'script') {
    if (!P.hidden && H.dist < 0.95) caught();
    else if (P.hidden && P.hideT > 0.5) {
      const h = P.hidden;
      const dh = Math.hypot(H.x - h.at[0], H.z - h.at[1]);
      if (dh < 1.75 && !P.holding && (H.state === 'search' || H.state === 'go' || H.state === 'still')) {
        H.breathHeard += dt * (1.2 + P.fear);
        if (H.breathHeard > 1.2) { setState('found'); H.yaw = Math.atan2(-(h.at[0] - H.x), -(h.at[1] - H.z)); sfx.hunterNotice(H.x, H.z, 1); }
      } else H.breathHeard = Math.max(0, H.breathHeard - dt * 0.5);
    }
  }

  // head: looks toward what it last heard, twitches
  H.twitch = Math.max(0, H.twitch - dt * 3);
  H.phase += H.vel * dt * 1.55;
  H.aware = clamp(H.state === 'still' ? H.aware - dt * 0.3 : H.aware + dt, 0, 1);
}

function caught() {
  setState('caught');
  G.caught++;
  P.caughtT = 0.001;
  sfx.caughtSting();
}

function plan(quiet) {
  if (findPath(H.x, H.z, H.tx, H.tz, H.path)) { H.pi = 0; setState('go'); H.repathT = 0.5; }
  else { setState('search', 3); }
  if (!quiet) H.clickT = 0.6;
}

// Follow the current path. Returns true when the end is reached.
function follow(dt, speed) {
  if (H.door) {
    H.speed = 0;
    if (H.door.open > 0.6) H.door = null;
    return false;
  }
  if (H.pi >= H.path.length) return true;
  const p = H.path[H.pi];
  const dx = p[0] - H.x, dz = p[1] - H.z, d = Math.hypot(dx, dz);
  if (d < 0.3) { H.pi++; return H.pi >= H.path.length; }
  // door ahead?
  const ax = H.x + dx / d * 0.5, az = H.z + dz / d * 0.5;
  const i = ci(ax), j = ci(az);
  if (inGrid(i, j) && kind[idx(i, j)] === 2) {
    const door = doors[doorOf[idx(i, j)]];
    if (door.open < 0.6 && !door.locked) { setDoor(door, true, true, 'hunter'); H.door = door; return false; }
  }
  moveToward(dx / d, dz / d, speed, dt);
  return false;
}

function moveToward(nx, nz, speed, dt) {
  const want = Math.atan2(-nx, -nz);
  const turn = angDiff(H.yaw, want);
  H.yaw += clamp(turn, -dt * 4, dt * 4);
  const align = Math.max(0.2, Math.cos(turn));
  H.speed += (speed * align - H.speed) * Math.min(1, dt * 4);
  const ox = H.x, oz = H.z;
  H.x += nx * H.speed * dt; H.z += nz * H.speed * dt;
  collideCircle(H, RAD * 0.7);
  const moved = Math.hypot(H.x - ox, H.z - oz);
  H.vel = moved / dt;
  H.stepAcc += moved;
  const stride = H.rush ? 1.0 : 0.75;
  if (H.stepAcc > stride) { H.stepAcc -= stride; sfx.hunterStep(H.x, H.z, H.rush ? 1 : 0.6); }
}

export function hunterRoom() { return roomAt(H.x, H.z); }
export { HIDES };
