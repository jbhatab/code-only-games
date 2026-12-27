// The foundry's machines. Each machine is a set of parts with their own hit shape and health group, posed every
// tick by procedural animation (walk cycles with planted feet and two bone IK). Shooting a group to zero tears those
// parts off; killing the core tears everything off.

import { ik2, segQuat, eulerQuat, qRot, qMul } from './rig.js';
import { clamp, wrapAngle, damp } from '../core/util.js';
import { HALF, BALC_Y } from './world.js';

const GRAV = 22;
const T3 = [0, 0, 0];
const T6 = [0, 0, 0, 0, 0, 0];
const QB = new Float32Array(4);
const QT = new Float32Array(4);

// ---------- type definitions ----------
// part: mesh name, group, damage multiplier, hit radius, kind ('s' sphere or 'c' capsule), local pose (for rigid parts)
function legParts(prefix, n, group, ra, rb) {
  const p = [];
  for (let i = 0; i < n; i++) {
    p.push({ mesh: prefix + 'A', group: group + i, mult: 1, r: ra, cap: true, leg: i, seg: 0 });
    p.push({ mesh: prefix + 'B', group: group + i, mult: 1, r: rb, cap: true, leg: i, seg: 1 });
  }
  return p;
}

export const TYPES = {
  tick: {
    name: 'TICK', score: 100, coreHp: 24, r: 0.5, h: 0.9, speed: 7.6, accel: 30, flyer: false, jump: 7.5,
    groups: { leg0: 6, leg1: 6, leg2: 6, leg3: 6, leg4: 6, leg5: 6 },
    parts: [
      { mesh: 'tickBody', group: 'core', mult: 1, r: 0.46, at: [0, 0, 0] },
      { mesh: 'tickEye', group: 'core', mult: 2, r: 0.2, at: [0, 0.06, 0.4] },
      ...legParts('tickLeg', 6, 'leg', 0.13, 0.11),
    ],
    legs: { n: 6, l1: 0.55, l2: 0.72, bodyY: 0.58, hips: [[0.3, 0, 0.26], [0.34, 0, 0], [0.3, 0, -0.26], [-0.3, 0, 0.26], [-0.34, 0, 0], [-0.3, 0, -0.26]], spread: 1.05, stride: 0.55, stepDur: 0.13, pole: 'up' },
    drop: 0.18, bounds: 1.0,
  },
  hornet: {
    name: 'HORNET', score: 150, coreHp: 30, r: 0.6, h: 0.8, speed: 9, accel: 14, flyer: true,
    groups: { rot0: 8, rot1: 8, rot2: 8, rot3: 8, gun: 12 },
    parts: [
      { mesh: 'hornetBody', group: 'core', mult: 1, r: 0.5, at: [0, 0, 0] },
      { mesh: 'hornetEye', group: 'core', mult: 2, r: 0.2, at: [0, 0.02, 0.45] },
      { mesh: 'hornetArm', group: 'rot0', mult: 1, r: 0.16, at: [0.42, 0.1, 0.34], rotY: 0.7 },
      { mesh: 'hornetArm', group: 'rot1', mult: 1, r: 0.16, at: [-0.42, 0.1, 0.34], rotY: -0.7 },
      { mesh: 'hornetArm', group: 'rot2', mult: 1, r: 0.16, at: [0.42, 0.1, -0.34], rotY: 2.44 },
      { mesh: 'hornetArm', group: 'rot3', mult: 1, r: 0.16, at: [-0.42, 0.1, -0.34], rotY: -2.44 },
      { mesh: 'hornetRotor', group: 'rot0', mult: 1, r: 0.36, at: [0.78, 0.2, 0.64], spin: 1 },
      { mesh: 'hornetRotor', group: 'rot1', mult: 1, r: 0.36, at: [-0.78, 0.2, 0.64], spin: -1 },
      { mesh: 'hornetRotor', group: 'rot2', mult: 1, r: 0.36, at: [0.78, 0.2, -0.64], spin: -1 },
      { mesh: 'hornetRotor', group: 'rot3', mult: 1, r: 0.36, at: [-0.78, 0.2, -0.64], spin: 1 },
      { mesh: 'hornetGun', group: 'gun', mult: 1, r: 0.22, at: [0, -0.4, 0.18] },
    ],
    drop: 0.22, bounds: 1.3,
  },
  welder: {
    name: 'WELDER', score: 250, coreHp: 70, r: 0.5, h: 2.1, speed: 8.4, accel: 26, flyer: false, jump: 9,
    groups: { leg0: 30, leg1: 30, torch: 22, claw: 22 },
    parts: [
      { mesh: 'welderPelvis', group: 'core', mult: 0.8, r: 0.3, at: [0, 0, 0] },
      { mesh: 'welderTorso', group: 'core', mult: 1, r: 0.44, at: [0, 0.5, 0.02] },
      { mesh: 'welderHead', group: 'core', mult: 2.2, r: 0.23, at: [0, 0.98, 0.12] },
      ...legParts('welderLeg', 2, 'leg', 0.15, 0.13),
      { mesh: 'welderArm', group: 'torch', mult: 1, r: 0.13, cap: true, arm: 0, seg: 0 },
      { mesh: 'welderTorch', group: 'torch', mult: 1, r: 0.15, cap: true, arm: 0, seg: 1 },
      { mesh: 'welderArm', group: 'claw', mult: 1, r: 0.13, cap: true, arm: 1, seg: 0 },
      { mesh: 'welderClaw', group: 'claw', mult: 1, r: 0.16, cap: true, arm: 1, seg: 1 },
    ],
    legs: { n: 2, l1: 0.62, l2: 0.68, bodyY: 1.08, hips: [[0.2, -0.06, 0], [-0.2, -0.06, 0]], spread: 0.32, stride: 0.95, stepDur: 0.2, pole: 'fwd' },
    drop: 0.35, bounds: 1.5,
  },
  smelter: {
    name: 'SMELTER', score: 400, coreHp: 170, r: 1.2, h: 2.9, speed: 2.9, accel: 8, flyer: false, jump: 0,
    groups: { leg0: 45, leg1: 45, leg2: 45, leg3: 45, plate0: 55, plate1: 55, crucible: 45 },
    parts: [
      { mesh: 'smelterHull', group: 'core', mult: 1, r: 0.95, at: [0, 0, 0] },
      { mesh: 'smelterEye', group: 'core', mult: 2.5, r: 0.22, at: [0, 0.1, 1.02] },
      { mesh: 'smelterPlate', group: 'plate0', mult: 1, r: 0.56, at: [0.5, 0.05, 0.98], rotY: 0.32 },
      { mesh: 'smelterPlate', group: 'plate1', mult: 1, r: 0.56, at: [-0.5, 0.05, 0.98], rotY: -0.32, flip: true },
      { mesh: 'smelterCrucible', group: 'crucible', mult: 1, r: 0.62, at: [0, 0.95, -0.35] },
      ...legParts('smelterLeg', 4, 'leg', 0.22, 0.2),
    ],
    legs: { n: 4, l1: 1.05, l2: 1.3, bodyY: 1.75, hips: [[0.75, -0.2, 0.6], [-0.75, -0.2, 0.6], [0.75, -0.2, -0.6], [-0.75, -0.2, -0.6]], spread: 1.75, stride: 1.1, stepDur: 0.42, pole: 'up', diag: true },
    drop: 0.9, bounds: 2.2,
  },
  lancer: {
    name: 'LANCER', score: 350, coreHp: 55, r: 0.6, h: 3.2, speed: 4, accel: 10, flyer: false, jump: 0,
    groups: { leg0: 26, leg1: 26, leg2: 26 },
    parts: [
      { mesh: 'lancerBody', group: 'core', mult: 1, r: 0.42, at: [0, 0, 0] },
      { mesh: 'lancerHead', group: 'core', mult: 2.4, r: 0.33, at: [0, 0.55, 0.12], head: true },
      ...legParts('lancerLeg', 3, 'leg', 0.14, 0.12),
    ],
    legs: { n: 3, l1: 1.45, l2: 1.65, bodyY: 2.45, hips: [[0, -0.1, 0.32], [0.28, -0.1, -0.16], [-0.28, -0.1, -0.16]], spread: 1.6, stride: 0.9, stepDur: 0.3, pole: 'up', radial: true },
    drop: 0.5, bounds: 2.5,
  },
  heart: {
    name: 'FOUNDRY HEART', score: 5000, coreHp: 1150, r: 3, h: 6, custom: true, boss: true, transfer: 0,
    groups: { shell: -1, vent0: 230, vent1: 230, vent2: 230, vent3: 230, arm0: 330, arm1: 330, frame: -1 },
    parts: [
      { mesh: 'heartCore', group: 'core', mult: 1, r: 1.5, target: true },
      { mesh: 'heartEye', group: 'core', mult: 1.6, r: 0.62, target: true },
      { mesh: 'heartShell', group: 'shell', mult: 1, r: 1.2 },
      { mesh: 'heartShell', group: 'shell', mult: 1, r: 1.2 },
      { mesh: 'heartShell', group: 'shell', mult: 1, r: 1.2 },
      { mesh: 'heartShell', group: 'shell', mult: 1, r: 1.2 },
      { mesh: 'heartVent', group: 'vent0', mult: 1, r: 1.0, target: true },
      { mesh: 'heartVent', group: 'vent1', mult: 1, r: 1.0, target: true },
      { mesh: 'heartVent', group: 'vent2', mult: 1, r: 1.0, target: true },
      { mesh: 'heartVent', group: 'vent3', mult: 1, r: 1.0, target: true },
      { mesh: 'heartRing', group: 'frame', mult: 1, r: 0, nohit: true },
      { mesh: 'heartCap', group: 'frame', mult: 1, r: 1.35 },
      { mesh: 'heartArm', group: 'arm0', mult: 1, r: 0.45, cap: true, bossArm: 0 },
      { mesh: 'heartLadle', group: 'arm0', mult: 1, r: 0.95 },
      { mesh: 'heartArm', group: 'arm1', mult: 1, r: 0.45, cap: true, bossArm: 1 },
      { mesh: 'heartLadle', group: 'arm1', mult: 1, r: 0.95 },
      { mesh: 'heartCable', group: 'frame', mult: 1, r: 0, nohit: true },
      { mesh: 'heartCable', group: 'frame', mult: 1, r: 0, nohit: true },
      { mesh: 'heartCable', group: 'frame', mult: 1, r: 0, nohit: true },
      { mesh: 'heartStream', group: 'arm0', mult: 1, r: 0, nohit: true },
      { mesh: 'heartStream', group: 'arm1', mult: 1, r: 0, nohit: true },
    ],
    drop: 0, bounds: 13,
  },
};

export const MESH_NAMES = [];
for (const k in TYPES) for (const p of TYPES[k].parts) if (!MESH_NAMES.includes(p.mesh)) MESH_NAMES.push(p.mesh);

let nextId = 1;

export class Enemy {
  constructor(typeName) {
    const T = TYPES[typeName];
    this.typeName = typeName; this.T = T; this.id = nextId++;
    this.alive = true;
    this.x = 0; this.y = 0; this.z = 0; this.vx = 0; this.vy = 0; this.vz = 0;
    this.r = T.r; this.h = T.h; this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.grounded = false; this.ground = null;
    this.hp = T.coreHp; this.maxHp = T.coreHp;
    this.groups = {};
    for (const g in T.groups) this.groups[g] = { hp: T.groups[g], max: T.groups[g], alive: true };
    const n = T.parts.length;
    this.n = n;
    this.attached = new Uint8Array(n).fill(1);
    this.pp = new Float32Array(n * 3); // part position (mesh origin)
    this.pq = new Float32Array(n * 4); // part rotation
    this.pc = new Float32Array(n * 3); // hit centre (sphere) or segment start (capsule)
    this.pb = new Float32Array(n * 3); // capsule segment end
    this.flash = new Float32Array(n); // hit flash 0..1
    this.pscl = new Float32Array(n * 3).fill(1); // part scale (only the boss uses it)
    this.state = 'spawn'; this.t = 0; this.cd = 1 + Math.random(); this.glow = 0; this.age = 0;
    this.side = Math.random() < 0.5 ? -1 : 1; this.goalX = 0; this.goalZ = 0; this.goalT = 0;
    this.speedMul = 1; this.lostLegs = 0; this.stunT = 0; this.spin = 0; this.bob = Math.random() * 10;
    this.hoverY = 4; this.target = null; this.aimX = 0; this.aimY = 0; this.aimZ = 0; this.charge = 0;
    this.lastHitT = 9; this.crash = false; this.armed = true; this.altArmed = true; this.walkPhase = 0;
    // procedural legs
    const L = T.legs;
    this.legs = [];
    if (L) {
      for (let i = 0; i < L.n; i++) {
        this.legs.push({ fx: 0, fy: 0, fz: 0, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0, s: -1, alive: true });
      }
    }
    this.cx = 0; this.cy = 0; this.cz = 0; this.br = T.bounds; // bounding sphere
  }
}

// ---------- the manager ----------
export class Enemies {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.byType = { tick: 0, hornet: 0, welder: 0, smelter: 0, lancer: 0, heart: 0 };
  }

  reset() { this.list.length = 0; for (const k in this.byType) this.byType[k] = 0; }

  get count() { return this.list.length; }

  spawn(typeName, x, y, z, opts) {
    const e = new Enemy(typeName);
    e.x = x; e.y = y; e.z = z;
    const p = this.game.player;
    e.yaw = Math.atan2(p.x - x, p.z - z);
    e.state = 'spawn'; e.t = 0;
    if (e.T.flyer) { e.hoverY = 3.5 + Math.random() * 3.5; e.vy = -2; }
    if (opts && opts.perch) { e.perch = opts.perch; }
    if (!e.T.custom) { this.placeFeet(e); this.pose(e, 0); }
    this.list.push(e);
    this.byType[typeName]++;
    this.game.emit('spawn', x, y, z, 0, 0, 0, e);
    return e;
  }

  placeFeet(e) {
    const L = e.T.legs;
    if (!L) return;
    const world = this.game.world;
    for (let i = 0; i < L.n; i++) {
      this.legHome(e, i, T3);
      const lg = e.legs[i];
      const gy = world.groundAt(T3[0], T3[2], e.y + 0.5);
      lg.fx = T3[0]; lg.fy = gy > -9 ? gy : e.y; lg.fz = T3[2]; lg.s = -1;
    }
  }

  // world position of a leg's resting foot spot
  legHome(e, i, out) {
    const L = e.T.legs, h = L.hips[i];
    let lx = h[0], lz = h[2];
    let len = Math.sqrt(lx * lx + lz * lz) || 1;
    const sx = lx / len, sz = lz / len;
    const fx = L.radial ? sx * L.spread : (Math.sign(lx) * L.spread);
    const fz = L.radial ? sz * L.spread : lz * 1.55;
    const c = Math.cos(e.yaw), s = Math.sin(e.yaw);
    out[0] = e.x + fx * c + fz * s;
    out[2] = e.z - fx * s + fz * c;
    out[1] = e.y;
  }

  update(dt) {
    const g = this.game;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      e.age += dt; e.t += dt; e.lastHitT += dt;
      for (let k = 0; k < e.n; k++) if (e.flash[k] > 0) e.flash[k] = Math.max(0, e.flash[k] - dt * 6);
      if (!e.alive) { this.list.splice(i, 1); this.byType[e.typeName]--; continue; }
      if (e.T.custom) { this.game.bossCtl.update(e, dt); continue; }
      if (this.frozen) { e.vx = 0; e.vz = 0; this.pose(e, dt); continue; }
      this.think(e, dt);
      this.pose(e, dt);
    }
  }

  // ---------- behaviour ----------
  think(e, dt) {
    const g = this.game, p = g.player, w = g.world;
    const dxp = p.x - e.x, dzp = p.z - e.z, dyp = (p.y + 1.2) - (e.y + e.h * 0.6);
    const distH = Math.sqrt(dxp * dxp + dzp * dzp) || 1e-3;
    const T = e.T;
    e.cd -= dt; e.stunT -= dt;
    const playerAlive = p.alive && g.phase === 'play';

    if (T.flyer) { this.thinkFlyer(e, dt, dxp, dzp, dyp, distH, playerAlive); return; }

    // ground machines
    let wantX = 0, wantZ = 0, speed = T.speed * e.speedMul;
    const faceYaw = Math.atan2(dxp, dzp);

    switch (e.typeName) {
      case 'tick': {
        // swarm: approach from an offset angle, then leap and bite
        if (e.goalT <= 0) {
          e.goalT = 1 + Math.random();
          const ang = faceYaw + Math.PI + e.side * (0.4 + Math.random() * 0.6);
          const rr = distH > 7 ? 2.5 : 0.5;
          e.goalX = p.x + Math.sin(ang) * rr; e.goalZ = p.z + Math.cos(ang) * rr;
        }
        e.goalT -= dt;
        wantX = e.goalX - e.x; wantZ = e.goalZ - e.z;
        if (e.state === 'leap') {
          speed = 0;
          if (e.grounded && e.t > 0.15) { e.state = 'move'; e.t = 0; }
          if (playerAlive && e.armed && this.near(e, p, 1.1)) { g.hurtPlayer(9, e.x, e.y + 0.5, e.z, 'bite'); e.armed = false; e.vx *= -0.3; e.vz *= -0.3; }
        } else if (playerAlive && e.grounded && distH < 5 && Math.abs(dyp) < 2.5 && e.cd <= 0 && e.lostLegs < 4 && e.state !== 'spawn') {
          // leap at the player
          e.state = 'leap'; e.t = 0; e.cd = 1.5 + Math.random(); e.armed = true;
          const tt = 0.42;
          e.vx = dxp / tt * 0.95; e.vz = dzp / tt * 0.95; e.vy = (dyp + 0.6 + 0.5 * GRAV * tt * tt) / tt;
          e.grounded = false; g.emit('leap', e.x, e.y, e.z, 0, 0, 0, e);
        }
        break;
      }
      case 'welder': {
        // flank to the side or behind the player, then rush in with the torch
        if (e.state === 'spawn') break;
        const pf = p.yaw; // player's facing yaw: forward = (-sin, -cos)
        if (e.state === 'move' || e.state === 'flank') {
          if (e.goalT <= 0) {
            e.goalT = 1.2 + Math.random();
            const fx = -Math.sin(pf), fz = -Math.cos(pf);
            // a point beside or behind the player, on the side it chose
            const ang = Math.atan2(fx, fz) + e.side * (1.7 + Math.random() * 0.8);
            const rr = 6 + Math.random() * 2;
            e.goalX = clamp(p.x + Math.sin(ang) * rr, -HALF + 2, HALF - 2); e.goalZ = clamp(p.z + Math.cos(ang) * rr, -HALF + 2, HALF - 2);
          }
          e.goalT -= dt;
          wantX = e.goalX - e.x; wantZ = e.goalZ - e.z;
          const gd = Math.sqrt(wantX * wantX + wantZ * wantZ);
          if (playerAlive && (gd < 2 || e.t > 4) && distH < 11 && e.cd <= 0) { e.state = 'rush'; e.t = 0; }
        } else if (e.state === 'rush') {
          wantX = dxp; wantZ = dzp; speed *= 1.25;
          if (distH < 3.6 && Math.abs(dyp) < 2) { e.state = 'windup'; e.t = 0; g.emit('windup', e.x, e.y + 1.5, e.z, 0, 0, 0, e); }
          if (e.t > 3) { e.state = 'move'; e.t = 0; e.side = -e.side; }
        } else if (e.state === 'windup') {
          speed *= 0.15; wantX = dxp; wantZ = dzp; e.glow = Math.min(1, e.t / 0.55);
          if (e.t > 0.55) {
            e.state = 'burn'; e.t = 0; e.armed = true;
            g.emit('torch', e.x, e.y + 1.4, e.z, Math.sin(e.yaw), 0, Math.cos(e.yaw), e);
          }
        } else if (e.state === 'burn') {
          speed = 0; e.glow = 1;
          if (e.armed && playerAlive) {
            // a cone in front
            const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
            const dot = (dxp * fx + dzp * fz) / distH;
            const hasTorch = e.groups.torch.alive;
            const reach = hasTorch ? 4.2 : 2.2;
            if (distH < reach && dot > 0.5 && Math.abs(dyp) < 2.2) {
              g.hurtPlayer(hasTorch ? 17 : 10, e.x, e.y + 1.4, e.z, hasTorch ? 'torch' : 'claw'); e.armed = false;
            }
          }
          if (e.t > 0.45) { e.state = 'move'; e.t = 0; e.cd = 2 + Math.random(); e.glow = 0; e.side = -e.side; e.goalT = 0; }
        }
        if (e.state === 'leap') { speed = 0; if (e.grounded && e.t > 0.2) { e.state = 'move'; e.t = 0; } }
        break;
      }
      case 'smelter': {
        // keep at range, lob slag globs on an arc at where the player will be
        if (e.state === 'spawn') break;
        const want = 12;
        if (distH > want + 2) { wantX = dxp; wantZ = dzp; } else if (distH < want - 3) { wantX = -dxp; wantZ = -dzp; }
        else { wantX = -dzp * e.side; wantZ = dxp * e.side; speed *= 0.5; }
        if (e.state === 'lob') {
          speed *= 0.2; e.glow = Math.min(1, e.t / 0.7);
          if (e.t > 0.7) {
            e.state = 'move'; e.t = 0; e.cd = 2.6 + Math.random() * 1.2; e.glow = 0;
            if (playerAlive) this.lob(e, p);
          }
        } else if (playerAlive && e.cd <= 0 && e.groups.crucible.alive && distH < 26) {
          e.state = 'lob'; e.t = 0; g.emit('windup', e.x, e.y + 2.6, e.z, 0, 0, 0, e);
        }
        if (Math.random() < dt * 0.15) e.side = -e.side;
        break;
      }
      case 'lancer': {
        // perch, charge a beam at the player, fire, move to another perch
        if (e.state === 'spawn') break;
        if (e.state === 'move') {
          speed = 0;
          if (e.t > 0.8 && e.cd <= 0 && playerAlive) {
            const ex = e.x, ey = e.y + 2.9, ez = e.z;
            if (w.los(ex, ey, ez, p.x, p.y + 1.3, p.z)) { e.state = 'charge'; e.t = 0; e.charge = 0; g.emit('charge', ex, ey, ez, 0, 0, 0, e); }
            else if (e.t > 3) this.lancerHop(e);
          }
        } else if (e.state === 'charge') {
          speed = 0;
          const ct = 1.45;
          e.charge = e.t / ct; e.glow = e.charge;
          // track the player, locking for the last 0.35 s
          if (e.t < ct - 0.35) { e.aimX = p.x; e.aimY = p.y + 1.15; e.aimZ = p.z; }
          if (e.t >= ct) {
            this.lancerFire(e);
            e.state = 'cool'; e.t = 0; e.glow = 0; e.charge = 0;
          }
        } else if (e.state === 'cool') {
          speed = 0;
          if (e.t > 1.1) { e.cd = 1.5 + Math.random(); if (Math.random() < 0.65) this.lancerHop(e); else { e.state = 'move'; e.t = 0; } }
        } else if (e.state === 'hop') {
          speed = 0;
          if (e.grounded && e.t > 0.3) { e.state = 'move'; e.t = 0; this.placeFeet(e); }
        }
        break;
      }
    }

    if (e.state === 'spawn') {
      speed *= 0.6;
      wantX = dxp; wantZ = dzp;
      if (e.t > 0.7) { e.state = e.typeName === 'welder' ? 'flank' : 'move'; e.t = 0; }
    }
    if (!playerAlive && e.typeName !== 'lancer') { wantX = Math.sin(e.age * 0.5 + e.id); wantZ = Math.cos(e.age * 0.4 + e.id); speed *= 0.3; }
    if (e.stunT > 0) speed *= 0.2;

    this.steerGround(e, dt, wantX, wantZ, speed, distH);

    // face: toward the player when attacking or close, else toward motion
    let targetYaw;
    const hs = Math.sqrt(e.vx * e.vx + e.vz * e.vz);
    if (e.state === 'charge' || e.state === 'cool') targetYaw = Math.atan2(e.aimX - e.x, e.aimZ - e.z);
    else if (distH < 9 || e.state === 'windup' || e.state === 'burn' || e.state === 'lob' || hs < 0.5 || e.typeName === 'smelter' || e.typeName === 'lancer') targetYaw = faceYaw;
    else targetYaw = Math.atan2(e.vx, e.vz);
    const turn = e.typeName === 'smelter' ? 1.6 : e.typeName === 'lancer' ? 2.5 : 9;
    e.yaw += clamp(wrapAngle(targetYaw - e.yaw), -turn * dt, turn * dt);
  }

  near(e, p, r) {
    const dx = p.x - e.x, dz = p.z - e.z, dy = (p.y + 0.9) - (e.y + 0.4);
    return dx * dx + dz * dz < (r + p.r) * (r + p.r) && Math.abs(dy) < 1.4;
  }

  steerGround(e, dt, wx, wz, speed, distH) {
    const g = this.game, w = g.world, p = g.player;
    let wl = Math.sqrt(wx * wx + wz * wz);
    if (wl > 1e-4) { wx /= wl; wz /= wl; } else { wx = 0; wz = 0; }
    if (wl < 0.6) speed *= wl / 0.6;
    // separation from other machines
    for (const o of this.list) {
      if (o === e || o.T.flyer) continue;
      const dx = e.x - o.x, dz = e.z - o.z, d2 = dx * dx + dz * dz, rr = e.r + o.r + 0.3;
      if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2); wx += dx / d * (rr - d) * 1.6; wz += dz / d * (rr - d) * 1.6; }
    }
    // avoid slag and tall obstacles by probing ahead; hop low ledges and channels
    if (e.grounded && speed > 0.1 && (wx !== 0 || wz !== 0)) {
      wl = Math.sqrt(wx * wx + wz * wz) || 1; wx /= wl; wz /= wl;
      const look = 1.2 + e.r;
      let best = -1, bx = wx, bz = wz;
      for (let k = 0; k < 7; k++) {
        const a = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.55 * e.side;
        const c = Math.cos(a), s = Math.sin(a);
        const dx = wx * c + wz * s, dz = -wx * s + wz * c;
        const px = e.x + dx * look, pz = e.z + dz * look;
        const gy = w.groundAt(px, pz, e.y + 0.6, e.r * 0.5);
        const lg = w.lastGround;
        const tall = this.blockedAt(e, px, pz);
        const slag = (lg && lg.slag) || w.puddleAt(px, gy, pz);
        if (!tall && !slag && gy > e.y - 2.5) { best = k; bx = dx; bz = dz; break; }
        if (k === 0 && slag && e.T.jump > 0 && lg && lg.kind === 'slag' && this.isChannel(px, pz)) {
          // hop the channel
          const far = w.groundAt(e.x + dx * 3.6, e.z + dz * 3.6, e.y + 0.6);
          if (far > e.y - 0.5 && !w.lastGround.slag) { e.vy = e.T.jump * 0.75; e.vx = dx * 7; e.vz = dz * 7; e.grounded = false; e.state = e.state === 'spawn' ? 'move' : e.state; best = 0; bx = dx; bz = dz; break; }
        }
        if (k === 0 && tall && e.T.jump > 0) {
          const top = this.blockTop;
          if (top - e.y < 2.6 && top - e.y > 0.4) { e.vy = Math.sqrt(2 * GRAV * (top - e.y + 0.6)); e.grounded = false; best = 0; break; }
        }
      }
      if (best >= 0) { wx = bx; wz = bz; } else { wx = -wx * 0.3; wz = -wz * 0.3; }
      // leap toward a player who is up high
      if (e.T.jump > 0 && g.player.alive && e.state !== 'leap' && e.state !== 'spawn' && e.cd <= 0.2) {
        const dy = p.y - e.y;
        if (dy > 1.6 && distH < 10 && distH > 1.5 && p.grounded) {
          const tt = 0.75 + dy * 0.05;
          const tx = p.x - (p.x - e.x) / distH * 1.2, tz = p.z - (p.z - e.z) / distH * 1.2;
          e.vx = (tx - e.x) / tt; e.vz = (tz - e.z) / tt; e.vy = (dy + 0.8 + 0.5 * GRAV * tt * tt) / tt;
          e.grounded = false; e.state = 'leap'; e.t = 0; e.cd = 2.5; e.armed = e.typeName === 'tick';
          g.emit('leap', e.x, e.y, e.z, 0, 0, 0, e);
        }
      }
    }
    if (e.grounded) {
      const tvx = wx * speed, tvz = wz * speed;
      const k = 1 - Math.exp(-e.T.accel * dt / Math.max(1, speed));
      e.vx += (tvx - e.vx) * k; e.vz += (tvz - e.vz) * k;
    }
    e.vy -= GRAV * dt;
    const wasG = e.grounded;
    w.moveActor(e, dt, 0.5);
    if (!wasG && e.grounded) {
      if (e.typeName !== 'tick') g.emit('land', e.x, e.y, e.z, e.r, 0, 0, e);
      if (e.state === 'hop' || e.state === 'leap') this.placeFeet(e);
    }
    if (e.inSlag) {
      // machines hate slag too
      e.vy = 7; e.grounded = false;
      this.damage(e, 0, e.typeName === 'smelter' ? 6 : 12, e.x, e.y, e.z, 0, 1, 0, 'slag');
    }
    const pud = w.puddleAt(e.x, e.y, e.z);
    if (pud && e.typeName !== 'smelter') this.damage(e, 0, 20 * dt, e.x, e.y, e.z, 0, 1, 0, 'slag');
  }

  isChannel(x, z) { return (Math.abs(x) < 1.6 || Math.abs(z) < 1.6) && (Math.abs(x) > 4.5 || Math.abs(z) > 4.5); }

  blockedAt(e, px, pz) {
    const w = this.game.world, r = e.r * 0.8;
    this.blockTop = 0;
    for (const b of w.boxes) {
      if (!b.solid || b.slag) continue;
      if (px + r <= b.x0 || px - r >= b.x1 || pz + r <= b.z0 || pz - r >= b.z1) continue;
      if (b.y1 > e.y + 0.5 && b.y0 < e.y + e.h) { this.blockTop = b.y1; return true; }
    }
    return false;
  }

  thinkFlyer(e, dt, dxp, dzp, dyp, distH, playerAlive) {
    const g = this.game, p = g.player, w = g.world;
    const live = e.groups;
    let rotors = 0; for (let i = 0; i < 4; i++) if (live['rot' + i].alive) rotors++;
    if (rotors <= 2 && !e.crash) { e.crash = true; e.state = 'crash'; e.t = 0; g.emit('crash', e.x, e.y, e.z, 0, 0, 0, e); }
    e.spin += dt * (e.crash ? 9 : 40);
    if (e.crash) {
      e.vy -= GRAV * 0.8 * dt; e.vx *= 0.995; e.vz *= 0.995;
      e.yaw += dt * 6;
      e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
      const gy = w.groundAt(e.x, e.z, e.y + 0.3);
      if (e.y - 0.4 <= gy || e.t > 4) { this.kill(e, 0, 1, 0, 'crash'); }
      return;
    }
    // orbit around the player at range, at an altitude, flanking
    if (e.goalT <= 0) {
      e.goalT = 1.5 + Math.random() * 1.5;
      const pf = Math.atan2(-Math.sin(p.yaw), -Math.cos(p.yaw));
      const ang = pf + e.side * (0.6 + Math.random() * 1.6);
      const rr = 9 + Math.random() * 6;
      e.goalX = clamp(p.x + Math.sin(ang) * rr, -HALF + 2.5, HALF - 2.5);
      e.goalZ = clamp(p.z + Math.cos(ang) * rr, -HALF + 2.5, HALF - 2.5);
      e.hoverY = clamp(p.y + 3 + Math.random() * 4, 3, 14);
      if (Math.random() < 0.3) e.side = -e.side;
    }
    e.goalT -= dt;
    if (e.state === 'spawn' && e.t > 0.6) { e.state = 'move'; e.t = 0; }
    let tx = e.goalX - e.x, tz = e.goalZ - e.z, ty = e.hoverY - e.y;
    // push away from boxes nearby
    for (const b of w.boxes) {
      if (!b.solid) continue;
      const cx = clamp(e.x, b.x0, b.x1), cy = clamp(e.y, b.y0, b.y1), cz = clamp(e.z, b.z0, b.z1);
      const ddx = e.x - cx, ddy = e.y - cy, ddz = e.z - cz, d2 = ddx * ddx + ddy * ddy + ddz * ddz;
      if (d2 < 4 && d2 > 1e-6) { const d = Math.sqrt(d2), f = (2 - d) * 6; tx += ddx / d * f; ty += ddy / d * f; tz += ddz / d * f; }
    }
    for (const o of this.list) {
      if (o === e || !o.T.flyer) continue;
      const ddx = e.x - o.x, ddy = e.y - o.y, ddz = e.z - o.z, d2 = ddx * ddx + ddy * ddy + ddz * ddz;
      if (d2 < 6 && d2 > 1e-6) { const d = Math.sqrt(d2); tx += ddx / d * 4; ty += ddy / d * 2; tz += ddz / d * 4; }
    }
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
    let sp = e.T.speed * Math.min(1, tl / 3) * (rotors < 4 ? 0.7 : 1);
    const k = 1 - Math.exp(-3 * dt);
    e.vx += (tx / tl * sp - e.vx) * k; e.vy += (ty / tl * sp - e.vy) * k; e.vz += (tz / tl * sp - e.vz) * k;
    // wobble
    e.bob += dt;
    e.vy += Math.sin(e.bob * 2.3 + e.id) * 0.6 * dt;
    e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
    e.x = clamp(e.x, -HALF + 1, HALF - 1); e.z = clamp(e.z, -HALF + 1, HALF - 1); e.y = clamp(e.y, 1.2, 15.5);
    // look at the player, tilt with velocity
    const fy = Math.atan2(dxp, dzp);
    e.yaw += clamp(wrapAngle(fy - e.yaw), -5 * dt, 5 * dt);
    // attack: bursts of three bolts, telegraphed by glow
    if (e.state === 'burst') {
      e.glow = 1;
      if (e.t > 0.12 * (e.shots + 1) && e.shots < 3) {
        e.shots++;
        if (playerAlive) this.fireBolt(e);
      }
      if (e.t > 0.5) { e.state = 'move'; e.t = 0; e.cd = 2.2 + Math.random() * 1.5; e.glow = 0; }
    } else if (e.state === 'aim') {
      e.glow = e.t / 0.55;
      if (e.t > 0.55) { e.state = 'burst'; e.t = 0; e.shots = 0; }
    } else if (playerAlive && e.cd <= 0 && e.groups.gun.alive && distH < 26) {
      const ey = e.y - 0.3;
      if (w.los(e.x, ey, e.z, p.x, p.y + 1.2, p.z)) { e.state = 'aim'; e.t = 0; g.emit('windup', e.x, e.y, e.z, 0, 0, 0, e); } else e.cd = 0.5;
    } else if (playerAlive && !e.groups.gun.alive && e.cd <= 0) {
      // gunless: ram
      e.goalX = p.x; e.goalZ = p.z; e.hoverY = p.y + 1.2; e.goalT = 1.5;
      if (this.near(e, p, 1.2)) { g.hurtPlayer(8, e.x, e.y, e.z, 'ram'); e.cd = 1.5; e.vx = -e.vx; e.vz = -e.vz; }
    }
  }

  fireBolt(e) {
    const g = this.game, p = g.player;
    const ox = e.x, oy = e.y - 0.42, oz = e.z;
    // lead the player a little, with some error
    const sp = 24;
    let tx = p.x + p.vx * 0.25, ty = p.y + 1.1, tz = p.z + p.vz * 0.25;
    const err = 0.6;
    tx += (Math.random() - 0.5) * err; ty += (Math.random() - 0.5) * err; tz += (Math.random() - 0.5) * err;
    let dx = tx - ox, dy = ty - oy, dz = tz - oz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    g.projectiles.spawn('bolt', ox, oy, oz, dx / d * sp, dy / d * sp, dz / d * sp, 7, e);
  }

  lob(e, p) {
    const g = this.game;
    const ox = e.x, oy = e.y + 2.75, oz = e.z;
    const tt = 1.15;
    const tx = p.x + p.vx * tt * 0.7, tz = p.z + p.vz * tt * 0.7, ty = p.y;
    const vx = (tx - ox) / tt, vz = (tz - oz) / tt, vy = (ty - oy + 0.5 * GRAV * tt * tt) / tt;
    g.projectiles.spawn('glob', ox, oy, oz, vx, vy, vz, 13, e);
  }

  lancerHop(e) {
    const g = this.game, pts = g.world.spawns.perch, p = g.player;
    // pick a perch with sight of the player, not too near
    let best = null, bs = -1e9;
    for (const q of pts) {
      const dx = q[0] - e.x, dz = q[2] - e.z;
      if (dx * dx + dz * dz < 9) continue;
      let taken = false;
      for (const o of this.list) if (o !== e && o.typeName === 'lancer' && Math.abs(o.x - q[0]) < 3 && Math.abs(o.z - q[2]) < 3) taken = true;
      if (taken) continue;
      const pd = Math.hypot(q[0] - p.x, q[2] - p.z);
      const s = -Math.abs(pd - 18) + Math.random() * 6 + (g.world.los(q[0], q[1] + 2.9, q[2], p.x, p.y + 1.2, p.z) ? 8 : 0);
      if (s > bs) { bs = s; best = q; }
    }
    if (!best) { e.state = 'move'; e.t = 0; return; }
    const tt = 1.3;
    const dy = best[1] - e.y;
    e.vx = (best[0] - e.x) / tt; e.vz = (best[2] - e.z) / tt; e.vy = (dy + 0.5 * GRAV * tt * tt) / tt;
    e.grounded = false; e.state = 'hop'; e.t = 0;
    g.emit('hop', e.x, e.y, e.z, 0, 0, 0, e);
  }

  lancerFire(e) {
    const g = this.game, p = g.player, w = g.world;
    const ox = e.x + Math.sin(e.yaw) * 0.6, oy = e.y + 2.95, oz = e.z + Math.cos(e.yaw) * 0.6;
    let dx = e.aimX - ox, dy = e.aimY - oy, dz = e.aimZ - oz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= d; dy /= d; dz /= d;
    const hit = g.tmpHit;
    let len = 60;
    if (w.raycast(ox, oy, oz, dx, dy, dz, 60, hit)) len = hit.t;
    // does the beam pass through the player capsule?
    const px = p.x - ox, pz = p.z - oz;
    let tp = px * dx + (p.y + 0.9 - oy) * dy + pz * dz;
    let hitP = false;
    if (tp > 0 && tp < len && p.alive) {
      const cx = ox + dx * tp - p.x, cz = oz + dz * tp - p.z, cy = oy + dy * tp;
      if (cx * cx + cz * cz < 0.75 * 0.75 && cy > p.y - 0.2 && cy < p.y + p.h + 0.2) hitP = true;
    }
    if (hitP) { g.hurtPlayer(26, ox, oy, oz, 'beam'); len = tp; }
    g.emit('beam', ox, oy, oz, dx * len, dy * len, dz * len, e);
  }

  // ---------- posing: write every part's transform ----------
  pose(e, dt) {
    const T = e.T, n = e.n;
    // body orientation: yaw plus lean from acceleration and damage
    const hs = Math.sqrt(e.vx * e.vx + e.vz * e.vz);
    const c = Math.cos(e.yaw), s = Math.sin(e.yaw);
    const fwdV = e.vx * s + e.vz * c, sideV = e.vx * c - e.vz * s;
    let pitchT = clamp(fwdV * 0.03, -0.25, 0.25), rollT = clamp(-sideV * 0.03, -0.3, 0.3);
    if (T.flyer) { pitchT = clamp(fwdV * 0.06, -0.5, 0.5); rollT = clamp(-sideV * 0.07, -0.6, 0.6); if (e.crash) { rollT += Math.sin(e.t * 9) * 0.6; pitchT += 0.4; } }
    if (e.lostLegs > 0 && !T.flyer) rollT += e.legLean || 0;
    e.pitch = damp(e.pitch, pitchT, 6, dt || 0.016);
    e.roll = damp(e.roll, rollT, 6, dt || 0.016);
    eulerQuat(e.yaw, e.pitch, e.roll, QB, 0);

    let rootY = e.y;
    if (T.legs) {
      this.walk(e, dt, hs);
      rootY = e.y + T.legs.bodyY * (1 - 0.35 * Math.min(1, e.lostLegs / (T.legs.n - 1))) + e.bodyBob;
      if (e.typeName === 'welder' && (e.state === 'windup' || e.state === 'burn')) rootY -= 0.12;
    } else if (T.flyer) {
      rootY = e.y + Math.sin(e.bob * 3.1 + e.id) * 0.05;
    }
    e.rootY = rootY;
    // rigid parts
    for (let i = 0; i < n; i++) {
      const pd = T.parts[i];
      if (pd.cap) continue;
      const at = pd.at;
      let ax = at[0], ay = at[1], az = at[2];
      if (e.typeName === 'welder' && i === 1) { ay += Math.sin(e.walkPhase * 2) * 0.02; }
      if (pd.head && e.typeName === 'lancer') { ay += e.state === 'charge' ? -0.05 : 0; }
      qRot(QB, 0, ax, ay, az, T3);
      const o3 = i * 3, o4 = i * 4;
      e.pp[o3] = e.x + T3[0]; e.pp[o3 + 1] = rootY + T3[1]; e.pp[o3 + 2] = e.z + T3[2];
      e.pc[o3] = e.pp[o3]; e.pc[o3 + 1] = e.pp[o3 + 1]; e.pc[o3 + 2] = e.pp[o3 + 2];
      if (pd.spin) {
        eulerQuat(e.spin * pd.spin, 0, 0, QT, 0);
        qMul(QB, 0, QT, 0, e.pq, o4);
      } else if (pd.rotY) {
        eulerQuat(pd.rotY, 0, 0, QT, 0);
        qMul(QB, 0, QT, 0, e.pq, o4);
      } else if (pd.head && e.typeName === 'lancer') {
        // the head aims at its target
        const tx = e.aimX - e.pp[o3], ty = e.aimY - e.pp[o3 + 1], tz = e.aimZ - e.pp[o3 + 2];
        const yaw = (e.state === 'charge' || e.state === 'cool') ? Math.atan2(tx, tz) : e.yaw;
        const pit = (e.state === 'charge' || e.state === 'cool') ? -Math.atan2(ty, Math.sqrt(tx * tx + tz * tz)) : 0;
        eulerQuat(yaw, pit, 0, e.pq, o4);
      } else {
        e.pq[o4] = QB[0]; e.pq[o4 + 1] = QB[1]; e.pq[o4 + 2] = QB[2]; e.pq[o4 + 3] = QB[3];
      }
    }
    // legs (capsule parts) and arms
    if (T.legs) this.poseLegs(e, rootY);
    if (e.typeName === 'welder') this.poseArms(e, rootY);
    // bounding sphere
    e.cx = e.x; e.cy = T.flyer ? e.y : e.y + e.h * 0.5; e.cz = e.z;
  }

  walk(e, dt, hs) {
    const T = e.T, L = T.legs, w = this.game.world;
    e.bodyBob = 0;
    if (!dt) return;
    const airborne = !e.grounded;
    e.walkPhase += dt * hs * 2.2;
    let stepping = 0, lean = 0, alive = 0;
    for (let i = 0; i < L.n; i++) if (e.legs[i].s >= 0) stepping++;
    for (let i = 0; i < L.n; i++) {
      const lg = e.legs[i];
      if (!lg.alive) { lean += L.hips[i][0] > 0 ? 0.12 : -0.12; continue; }
      alive++;
      this.legHome(e, i, T3);
      // predict ahead along velocity
      const ahead = L.stepDur * 1.6;
      let hx = T3[0] + e.vx * ahead, hz = T3[2] + e.vz * ahead;
      if (airborne) {
        // tuck legs toward the home spot under the body
        lg.fx = damp(lg.fx, T3[0], 14, dt); lg.fz = damp(lg.fz, T3[2], 14, dt); lg.fy = damp(lg.fy, e.y - 0.1, 14, dt); lg.s = -1;
        continue;
      }
      if (lg.s >= 0) {
        lg.s += dt / L.stepDur;
        const k = Math.min(1, lg.s);
        const kk = k * k * (3 - 2 * k);
        lg.fx = lg.sx + (lg.tx - lg.sx) * kk; lg.fz = lg.sz + (lg.tz - lg.sz) * kk;
        lg.fy = lg.sy + (lg.ty - lg.sy) * kk + Math.sin(k * Math.PI) * Math.min(0.5, 0.12 + L.stride * 0.25);
        if (lg.s >= 1) {
          lg.s = -1; lg.fx = lg.tx; lg.fy = lg.ty; lg.fz = lg.tz;
          if (e.typeName === 'smelter' || e.typeName === 'lancer') this.game.emit('step', lg.fx, lg.fy, lg.fz, e.typeName === 'smelter' ? 1 : 0.6, 0, 0, e);
          else if (e.typeName === 'welder') this.game.emit('step', lg.fx, lg.fy, lg.fz, 0.35, 0, 0, e);
        }
      } else {
        const dx = hx - lg.fx, dz = hz - lg.fz;
        const d = Math.sqrt(dx * dx + dz * dz);
        // alternate: diagonal pairs or odd/even legs
        const grp = gaitGroup(L, i);
        let other = false;
        for (let j = 0; j < L.n; j++) {
          if (j === i || e.legs[j].s < 0) continue;
          const gj = gaitGroup(L, j);
          if (gj !== grp || L.n === 2) other = true;
        }
        if (d > L.stride * 0.6 && !other && stepping < Math.ceil(L.n / 2)) {
          lg.s = 0; lg.sx = lg.fx; lg.sy = lg.fy; lg.sz = lg.fz;
          lg.tx = hx; lg.tz = hz;
          const gy = w.groundAt(hx, hz, e.y + 1.0);
          lg.ty = gy > e.y - 3 ? gy : e.y;
          stepping++;
        }
      }
    }
    e.legLean = clamp(lean, -0.45, 0.45);
    // body bob from steps in flight
    let lift = 0;
    for (let i = 0; i < L.n; i++) if (e.legs[i].s >= 0) lift += Math.sin(e.legs[i].s * Math.PI);
    e.bodyBob = -0.04 * (stepping > 0 ? 1 : 0) + lift * 0.03;
  }

  poseLegs(e, rootY) {
    const T = e.T, L = T.legs;
    for (let i = 0; i < T.parts.length; i++) {
      const pd = T.parts[i];
      if (pd.leg === undefined || pd.seg !== 0) continue;
      const li = pd.leg, lg = e.legs[li];
      const h = L.hips[li];
      qRot(QB, 0, h[0], h[1], h[2], T3);
      const hx = e.x + T3[0], hy = rootY + T3[1], hz = e.z + T3[2];
      // pole: knees up and outward for spiders, forward for bipeds
      let px, py, pz;
      if (L.pole === 'fwd') { px = Math.sin(e.yaw) * 1; py = 0.2; pz = Math.cos(e.yaw) * 1; }
      else {
        qRot(QB, 0, h[0], 0, h[2], T3);
        const l = Math.sqrt(T3[0] * T3[0] + T3[2] * T3[2]) || 1;
        px = T3[0] / l * 0.6; py = 1; pz = T3[2] / l * 0.6;
      }
      let fx = lg.fx, fy = lg.fy, fz = lg.fz;
      if (!lg.alive) continue;
      ik2(hx, hy, hz, fx, fy, fz, L.l1, L.l2, px, py, pz, T6);
      const kx = T6[0], ky = T6[1], kz = T6[2];
      fx = T6[3]; fy = T6[4]; fz = T6[5];
      const a = i, b = i + 1;
      // segment A: hip to knee
      e.pp[a * 3] = hx; e.pp[a * 3 + 1] = hy; e.pp[a * 3 + 2] = hz;
      segQuat(hx, hy, hz, kx, ky, kz, 0, 1, 0, e.pq, a * 4);
      e.pc[a * 3] = hx; e.pc[a * 3 + 1] = hy; e.pc[a * 3 + 2] = hz;
      e.pb[a * 3] = kx; e.pb[a * 3 + 1] = ky; e.pb[a * 3 + 2] = kz;
      // segment B: knee to foot
      e.pp[b * 3] = kx; e.pp[b * 3 + 1] = ky; e.pp[b * 3 + 2] = kz;
      segQuat(kx, ky, kz, fx, fy, fz, 0, 1, 0, e.pq, b * 4);
      e.pc[b * 3] = kx; e.pc[b * 3 + 1] = ky; e.pc[b * 3 + 2] = kz;
      e.pb[b * 3] = fx; e.pb[b * 3 + 1] = fy; e.pb[b * 3 + 2] = fz;
    }
  }

  poseArms(e, rootY) {
    const T = e.T;
    const fwdx = Math.sin(e.yaw), fwdz = Math.cos(e.yaw);
    for (let i = 0; i < T.parts.length; i++) {
      const pd = T.parts[i];
      if (pd.arm === undefined || pd.seg !== 0) continue;
      const side = pd.arm === 0 ? -1 : 1; // torch arm on the right (-x local)
      qRot(QB, 0, side * 0.46, 0.72, 0.02, T3);
      const sx = e.x + T3[0], sy = rootY + T3[1], sz = e.z + T3[2];
      // hand target: swinging at the side when walking, forward when attacking
      let lx, ly, lz;
      const attack = e.state === 'windup' || e.state === 'burn' || e.state === 'rush';
      if (attack && pd.arm === 0) { lx = side * 0.25; ly = 0.65; lz = 0.95; }
      else if (attack) { lx = side * 0.55; ly = 0.35; lz = 0.6; }
      else { const sw = Math.sin(e.walkPhase + pd.arm * Math.PI) * 0.3; lx = side * 0.62; ly = 0.05; lz = 0.2 + sw; }
      qRot(QB, 0, lx, ly, lz, T3);
      const hx = e.x + T3[0], hy = rootY + T3[1], hz = e.z + T3[2];
      // elbow: simple bend outward and back
      ik2(sx, sy, sz, hx, hy, hz, 0.5, 0.56, side * Math.cos(e.yaw) * 0.6 - fwdx * 0.5, -0.6, -side * Math.sin(e.yaw) * 0.6 - fwdz * 0.5, T6);
      const a = i, b = i + 1;
      e.pp[a * 3] = sx; e.pp[a * 3 + 1] = sy; e.pp[a * 3 + 2] = sz;
      segQuat(sx, sy, sz, T6[0], T6[1], T6[2], fwdx, 0, fwdz, e.pq, a * 4);
      e.pc[a * 3] = sx; e.pc[a * 3 + 1] = sy; e.pc[a * 3 + 2] = sz;
      e.pb[a * 3] = T6[0]; e.pb[a * 3 + 1] = T6[1]; e.pb[a * 3 + 2] = T6[2];
      e.pp[b * 3] = T6[0]; e.pp[b * 3 + 1] = T6[1]; e.pp[b * 3 + 2] = T6[2];
      segQuat(T6[0], T6[1], T6[2], T6[3], T6[4], T6[5], 0, 1, 0, e.pq, b * 4);
      e.pc[b * 3] = T6[0]; e.pc[b * 3 + 1] = T6[1]; e.pc[b * 3 + 2] = T6[2];
      e.pb[b * 3] = T6[3]; e.pb[b * 3 + 1] = T6[4]; e.pb[b * 3 + 2] = T6[5];
    }
  }

  // ---------- damage ----------
  // apply damage to part pi of machine e. Returns true when it died.
  damage(e, pi, dmg, hx, hy, hz, dx, dy, dz, src) {
    if (!e.alive) return false;
    const g = this.game, pd = e.T.parts[pi];
    e.flash[pi] = 1; e.lastHitT = 0;
    if (e.T.boss && (e.intro || e.dying)) { g.emit('ping', hx, hy, hz, 0, 0, 0, e); return false; }
    if (pd.group === 'core') {
      if (e.shielded) { g.emit('ping', hx, hy, hz, 0, 0, 0, e); return false; }
      const d = dmg * pd.mult;
      e.hp -= d;
      g.stats.dmg += d;
      if (pd.mult > 1.5) g.emit('weakhit', hx, hy, hz, 0, 0, 0, e);
      if (e.hp <= 0) { if (e.T.boss) { e.hp = 0; g.bossCtl.die(e); return false; } this.kill(e, dx, dy, dz, src); return true; }
    } else {
      const gr = e.groups[pd.group];
      if (!gr.alive) return false;
      if (gr.hp < 0) { g.emit('ping', hx, hy, hz, 0, 0, 0, e); return false; }
      gr.hp -= dmg;
      g.stats.dmg += dmg;
      const tr = e.T.transfer === undefined ? 0.3 : e.T.transfer;
      if (!pd.group.startsWith('plate')) e.hp -= dmg * tr;
      if (gr.hp <= 0) { gr.hp = 0; this.breakGroup(e, pd.group, dx, dy, dz); }
      if (e.hp <= 0 && !e.T.boss) { this.kill(e, dx, dy, dz, src); return true; }
    }
    if (e.typeName === 'welder' && e.state === 'move' && Math.random() < 0.3) e.side = -e.side;
    return false;
  }

  breakGroup(e, group, dx, dy, dz) {
    const g = this.game, T = e.T;
    const gr = e.groups[group];
    gr.alive = false;
    for (let i = 0; i < e.n; i++) {
      if (T.parts[i].group !== group || !e.attached[i]) continue;
      e.attached[i] = 0;
      g.emit('detach', e.pp[i * 3], e.pp[i * 3 + 1], e.pp[i * 3 + 2], dx * 4 + e.vx, dy * 4 + 2 + e.vy * 0.5, dz * 4 + e.vz, e, i);
    }
    g.score += 15; g.stats.parts++;
    if (group.startsWith('leg')) {
      const li = +group.slice(3);
      if (e.legs[li]) e.legs[li].alive = false;
      e.lostLegs++;
      const n = T.legs.n;
      e.speedMul = Math.max(0.2, 1 - e.lostLegs / n * 0.9);
      if ((e.typeName === 'welder' && e.lostLegs >= 1)) { e.speedMul = 0.3; }
      if ((e.typeName === 'lancer' && e.lostLegs >= 2) || (e.typeName === 'tick' && e.lostLegs >= 5) || (e.typeName === 'smelter' && e.lostLegs >= 3)) {
        this.kill(e, dx, dy, dz, 'legs');
      }
    }
    if (group === 'crucible') {
      // spill: a puddle around it, it hurts itself
      g.world.puddles.push({ x: e.x, y: e.y, z: e.z, r: 2.6, t: 6 });
      g.emit('spill', e.x, e.y + 2.5, e.z, 0, 0, 0, e);
      e.hp -= 40;
      if (e.hp <= 0) this.kill(e, dx, dy, dz, 'spill');
    }
    if (group === 'torch') e.altArmed = false;
    if (e.T.boss) g.bossCtl.onBreak(e, group);
    g.emit('break', e.x, e.y + e.h * 0.5, e.z, 0, 0, 0, e);
  }

  kill(e, dx, dy, dz, src) {
    if (!e.alive) return;
    const g = this.game, T = e.T;
    e.alive = false;
    for (let i = 0; i < e.n; i++) {
      if (!e.attached[i]) continue;
      e.attached[i] = 0;
      const ox = e.pp[i * 3] - e.x, oz = e.pp[i * 3 + 2] - e.z;
      const ol = Math.sqrt(ox * ox + oz * oz) || 1;
      const burst = 3 + Math.random() * 3;
      g.emit('detach', e.pp[i * 3], e.pp[i * 3 + 1], e.pp[i * 3 + 2],
        ox / ol * burst + dx * 5 + e.vx * 0.6, 3 + Math.random() * 4 + dy * 2, oz / ol * burst + dz * 5 + e.vz * 0.6, e, i);
    }
    g.onKill(e, src);
  }

  // test a ray against every machine's parts. calls cb(e, partIndex, t) for hits closer than maxT; returns nearest t
  rayParts(ox, oy, oz, dx, dy, dz, maxT, out) {
    let best = maxT, be = null, bp = -1;
    for (const e of this.list) {
      if (!e.alive) continue;
      // broad phase
      const lx = e.cx - ox, ly = e.cy - oy, lz = e.cz - oz;
      const tc = lx * dx + ly * dy + lz * dz;
      if (tc < -e.br || tc - e.br > best) continue;
      const d2 = lx * lx + ly * ly + lz * lz - tc * tc;
      if (d2 > e.br * e.br * 1.6) continue;
      for (let i = 0; i < e.n; i++) {
        if (!e.attached[i]) continue;
        const pd = e.T.parts[i];
        if (pd.nohit) continue;
        let t;
        if (pd.cap) t = rayCapsuleIdx(ox, oy, oz, dx, dy, dz, e, i, pd.r);
        else t = raySphereIdx(ox, oy, oz, dx, dy, dz, e, i, pd.r);
        if (t >= 0 && t < best) { best = t; be = e; bp = i; }
      }
    }
    out.e = be; out.part = bp; out.t = best;
    return be !== null;
  }
}

import { raySphere, rayCapsule } from './rig.js';
function gaitGroup(L, i) {
  if (L.diag) return (i === 0 || i === 3) ? 0 : 1;
  if (L.n === 3) return i;
  if (L.n === 6) return i < 3 ? i % 2 : ((i - 3) % 2) ^ 1;
  return i % 2;
}
function raySphereIdx(ox, oy, oz, dx, dy, dz, e, i, r) {
  return raySphere(ox, oy, oz, dx, dy, dz, e.pc[i * 3], e.pc[i * 3 + 1], e.pc[i * 3 + 2], r);
}
function rayCapsuleIdx(ox, oy, oz, dx, dy, dz, e, i, r) {
  return rayCapsule(ox, oy, oz, dx, dy, dz, e.pc[i * 3], e.pc[i * 3 + 1], e.pc[i * 3 + 2], e.pb[i * 3], e.pb[i * 3 + 1], e.pb[i * 3 + 2], r);
}
