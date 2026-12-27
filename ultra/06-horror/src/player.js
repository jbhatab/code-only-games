// The player: walking, creeping and running, footsteps and the noise they make, the flashlight,
// hiding and holding your breath.
import { input } from './input.js';
import { G, emitNoise, clamp, lerp, rng, say, wrapAngle } from './state.js';
import { ROOMS, START, HIDES } from './layout.js';
import { collideCircle, roomAt, wetAt, glassAt } from './world.js';
import * as sfx from './audio.js';
import { H } from './hunter.js';

export const P = {
  x: 0, z: 0, yaw: 0, pitch: 0, eye: 1.62,
  vx: 0, vz: 0, moving: 0, mode: 'walk',
  stepAcc: 0, stepSide: 0, bobT: 0, bobAmp: 0, roll: 0,
  light: true, battery: 0.9, flick: 1, deadT: 0, lightOverride: 0,
  hidden: null, hideT: 0, hideDir: 0, from: null, adapt: 0, peek: 0.35,
  air: 1, holding: false, holdT: 0, gaspLock: 0, breathT: 0,
  fear: 0, room: -1, lastRoom: -1,
  caughtT: 0, shakeT: 0,
  camX: 0, camY: 1.62, camZ: 0, camYaw: 0, camPitch: 0,
  ring: 0,
};

const R = 0.28;
const SPEED = { creep: 0.95, walk: 1.75, run: 3.7 };
const STEP = { creep: 0.52, walk: 0.72, run: 0.98 };
// noise radius in metres per surface and gait
const LOUD = {
  marble: [2.2, 8.0, 16], wood: [1.8, 7.0, 15], parquet: [2.0, 7.5, 15], carpet: [1.1, 4.5, 11],
  tile: [2.2, 8.0, 16], concrete: [1.8, 6.5, 14], wet: [3.0, 9.0, 17], glass: [6.0, 12.0, 20], runner: [1.1, 4.2, 10.5],
};

export function resetPlayer() {
  P.x = START.p[0]; P.z = START.p[1];
  P.yaw = (START.look + 180) * Math.PI / 180; P.pitch = -0.05;
  P.vx = P.vz = 0; P.adapt = 0; P.peek = 0.35; P.hidden = null; P.hideT = 0; P.air = 1; P.holding = false; P.gaspLock = 0;
  P.light = true; P.battery = 0.9; P.flick = 1; P.deadT = 0; P.lightOverride = 0;
  P.fear = 0; P.caughtT = 0; P.stepAcc = 0; P.bobAmp = 0; P.room = roomAt(P.x, P.z);
  syncCamera(1);
}

export function surfaceAt(x, z) {
  if (glassAt(x, z)) return 'glass';
  if (wetAt(x, z) > 0.25) return 'wet';
  const r = roomAt(x, z);
  if (r < 0) return 'wood';
  const room = ROOMS[r];
  if (room.runner && Math.abs(z - (room.r[1] + room.r[3]) / 2) < 0.7) return 'runner';
  return room.floor;
}

export function updatePlayer(dt) {
  if (G.phase !== 'play') return;
  if (P.caughtT > 0) {
    // it is right there: the eyes go to it
    P.caughtT += dt;
    // you stumble back a step; it bends down to your face
    if (P.caughtT < 0.45) {
      const dx = P.x - H.x, dz = P.z - H.z, dl = Math.hypot(dx, dz) || 1;
      if (dl < 1.3) { P.x += dx / dl * dt * 1.6; P.z += dz / dl * dt * 1.6; collideCircle(P, 0.3); }
    }
    // the eyes go to its face (half a metre ahead of its body when it bends to you)
    const hx = H.x - Math.sin(H.yaw) * 0.53, hz = H.z - Math.cos(H.yaw) * 0.53;
    const wantYaw = Math.atan2(-(hx - P.camX), -(hz - P.camZ));
    const wantPitch = Math.atan2(1.56 - P.camY, Math.max(0.3, Math.hypot(hx - P.camX, hz - P.camZ)));
    const k = 1 - Math.exp(-dt * 9);
    P.yaw += wrapAngle(wantYaw - P.yaw) * k; P.pitch += (wantPitch - P.pitch) * k;
    P.fear = 1;
    syncCamera(dt); return;
  }

  // looking
  const lookScale = P.hidden ? 0.6 : 1;
  P.yaw = wrapAngle(P.yaw + input.lookDX * lookScale);
  P.pitch = clamp(P.pitch + input.lookDY * lookScale, -1.35, 1.25);
  if (P.hidden && P.hideT >= 1) {
    // inside a hiding place you can only look a little
    const base = (P.hidden.look + 180) * Math.PI / 180;
    const d = wrapAngle(P.yaw - base);
    P.yaw = base + clamp(d, -0.6, 0.6);
    P.pitch = clamp(P.pitch, -0.5, 0.4);
  }

  updateLight(dt);
  // eyes adapt to the dark when the torch is off; the crack of a hiding place narrows as you hold still
  const dark = !(P.light && P.battery > 0) || P.hidden;
  P.adapt = clamp(P.adapt + (dark ? dt / (P.hidden ? 2.5 : 5) : -dt / 0.7), 0, 1);
  P.peek = lerp(P.peek, P.holding ? 0 : 0.35, Math.min(1, dt * 4));
  updateBreath(dt);

  if (P.hidden || G.ui) {
    P.vx *= 0.8; P.vz *= 0.8; P.moving = 0;
    if (P.hidden) updateHide(dt);
    syncCamera(dt);
    return;
  }

  // moving
  let mx = input.moveX, my = input.moveY;
  const ml = Math.hypot(mx, my);
  if (ml > 1) { mx /= ml; my /= ml; }
  let mode = 'walk';
  if (input.run && ml > 0.1) mode = 'run';
  else if (input.creep) mode = 'creep';
  P.mode = mode;
  let target = SPEED[mode];
  if (mode === 'creep' && input.lastDevice === 'touch') target *= clamp(input.speed / 0.62, 0.35, 1);
  const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw);
  // forward = (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw)
  const wx = (-sy * my + cy * mx) * target, wz = (-cy * my - sy * mx) * target;
  const acc = ml > 0.05 ? 9 : 12;
  P.vx = lerp(P.vx, ml > 0.05 ? wx : 0, 1 - Math.exp(-acc * dt));
  P.vz = lerp(P.vz, ml > 0.05 ? wz : 0, 1 - Math.exp(-acc * dt));
  const ox = P.x, oz = P.z;
  P.x += P.vx * dt; P.z += P.vz * dt;
  collideCircle(P, R);
  const moved = Math.hypot(P.x - ox, P.z - oz);
  P.moving = moved / dt;
  P.room = roomAt(P.x, P.z);

  // footsteps
  if (P.moving > 0.25) {
    P.stepAcc += moved;
    const len = STEP[mode];
    if (P.stepAcc >= len) {
      P.stepAcc -= len;
      footstep(mode);
    }
    P.bobT += moved / STEP[mode] * Math.PI;
  } else {
    P.stepAcc = Math.min(P.stepAcc, STEP.walk * 0.5);
  }
  const bobTarget = P.moving > 0.25 ? (mode === 'run' ? 1 : mode === 'creep' ? 0.35 : 0.6) : 0;
  P.bobAmp = lerp(P.bobAmp, bobTarget, 1 - Math.exp(-6 * dt));

  // continuous breathing is a very quiet noise; the hunter has to be right on you to hear it
  P.breathT += dt;
  if (P.breathT > 0.5) {
    P.breathT = 0;
    if (!P.holding) emitNoise(P.x, P.z, 1.0 + P.fear * 0.9 + (mode === 'run' ? 0.8 : 0), 'player', 'breath');
  }
  syncCamera(dt);
}

function footstep(mode) {
  const surf = surfaceAt(P.x, P.z);
  const gait = mode === 'creep' ? 0 : mode === 'walk' ? 1 : 2;
  let r = LOUD[surf][gait];
  if ((surf === 'wood' || surf === 'parquet') && rng() < 0.18) { r += 3; sfx.creak(P.x, 0, P.z, 0.35 + gait * 0.2, true); }
  P.stepSide ^= 1;
  emitNoise(P.x, P.z, r, 'player', 'step');
  sfx.footstep(surf, gait, P.stepSide);
}

function updateLight(dt) {
  if (input.pressed.has('light')) {
    if (P.battery <= 0) { say('The flashlight is dead.', 2); sfx.click(true); }
    else { P.light = !P.light; sfx.click(P.light); emitNoise(P.x, P.z, 1.2, 'player', 'click'); }
  }
  if (P.light && !P.hidden) P.battery = Math.max(0, P.battery - dt / 230);
  if (P.battery <= 0 && P.light) { P.light = false; say('The flashlight is dead. Find batteries.', 3); }
  // flicker: low battery, the director, and the hunter close by
  let f = 1;
  if (P.battery < 0.22) {
    const k = (0.22 - P.battery) / 0.22;
    if (rng() < 0.02 + k * 0.08) P.deadT = rng() * (0.05 + k * 0.35);
    f = 1 - k * 0.45;
  }
  if (P.deadT > 0) { P.deadT -= dt; f *= 0.08 + rng() * 0.15; }
  if (P.lightOverride > 0) { P.lightOverride -= dt; f = rng() < 0.15 ? 0.25 : 0.0; }
  P.flick = lerp(P.flick, f, 1 - Math.exp(-40 * dt));
}

function updateBreath(dt) {
  const want = input.breath && P.gaspLock <= 0;
  if (want && P.air > 0) {
    if (!P.holding) { P.holding = true; P.holdT = 0; sfx.breathHold(true); }
    P.holdT += dt;
    P.air = Math.max(0, P.air - dt / 12);
    if (P.air <= 0) {
      P.holding = false; P.gaspLock = 3; sfx.gasp();
      emitNoise(P.x, P.z, 9, 'player', 'gasp');
      say('You gasp for air.', 2);
    }
  } else {
    if (P.holding) {
      P.holding = false; sfx.breathHold(false);
      if (P.holdT > 9.5) emitNoise(P.x, P.z, 2.5, 'player', 'exhale');
    }
    P.air = Math.min(1, P.air + dt / 4.5);
  }
  if (P.gaspLock > 0) P.gaspLock -= dt;
}

export function enterHide(h) {
  P.hidden = h; P.hideT = 0; P.hideDir = 1;
  P.from = { x: P.x, z: P.z, yaw: P.yaw, pitch: P.pitch, light: P.light };
  P.light = false;
  G.hides++;
  sfx.hideRustle(h.curtain ? 'curtain' : h.low ? 'cart' : 'wardrobe', true);
  emitNoise(h.at[0], h.at[1], h.curtain ? 2.0 : 2.6, 'player', 'hide');
}

export function leaveHide() {
  if (!P.hidden) return;
  P.hideDir = -1;
  sfx.hideRustle(P.hidden.curtain ? 'curtain' : P.hidden.low ? 'cart' : 'wardrobe', false);
  emitNoise(P.hidden.at[0], P.hidden.at[1], P.hidden.curtain ? 2.0 : 3.0, 'player', 'hide');
}

function updateHide(dt) {
  const h = P.hidden;
  P.hideT = clamp(P.hideT + P.hideDir * dt / 0.75, 0, 1);
  if (P.hideDir > 0 && P.hideT >= 1 && P.hideDir === 1) {
    P.hideDir = 0; P.yaw = (h.look + 180) * Math.PI / 180; P.pitch = -0.05;
  }
  if (P.hideDir < 0 && P.hideT <= 0) {
    P.x = h.at[0]; P.z = h.at[1];
    P.light = P.from ? P.from.light : true;
    P.hidden = null; P.hideDir = 0;
    collideCircle(P, R);
  }
}

export function hideById(id) { return HIDES.find(h => h.id === id); }

const ease = (t) => t * t * (3 - 2 * t);
export function syncCamera(dt) {
  let x = P.x, y = P.eye, z = P.z;
  if (P.hidden) {
    const h = P.hidden;
    const t = ease(P.hideT);
    const fx = P.hideDir >= 0 ? (P.from ? P.from.x : h.at[0]) : h.at[0];
    const fz = P.hideDir >= 0 ? (P.from ? P.from.z : h.at[1]) : h.at[1];
    x = lerp(fx, h.eye[0], t); y = lerp(P.eye, h.eye[1], t); z = lerp(fz, h.eye[2], t);
  }
  const b = P.bobAmp;
  const bx = Math.cos(P.bobT * 0.5) * 0.035 * b;
  const by = Math.abs(Math.sin(P.bobT * 0.5)) * 0.05 * b;
  const cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
  P.camX = x + cy * bx; P.camZ = z - sy * bx; P.camY = y + by - 0.025 * b;
  P.camYaw = P.yaw; P.camPitch = P.pitch;
  // the torch trails the eyes a touch (snaps when placed)
  if (dt >= 1 || P.aimYaw === undefined) { P.aimYaw = P.yaw; P.aimPitch = P.pitch; }
  else {
    const k = 1 - Math.exp(-18 * dt);
    P.aimYaw += wrapAngle(P.yaw - P.aimYaw) * k; P.aimPitch += (P.pitch - P.aimPitch) * k;
  }
  P.roll = lerp(P.roll, -input.moveX * 0.012 + Math.sin(P.bobT * 0.5) * 0.006 * b, 1 - Math.exp(-5 * (dt || 0.016)));
}
