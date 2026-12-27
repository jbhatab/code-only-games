// The Foundry Heart: a hanging crucible machine that descends through the turbine shaft.
// Phase 1: four vents glow; two ladle arms orbit and pour slag; vents fire bolt fans. Break the vents.
// Phase 2: the shell blows off, the core is exposed; its eye sweeps a beam and it rains slag. Cool the core.

import { eulerQuat, qRot, qMul, segQuat } from './rig.js';
import { clamp, wrapAngle, damp } from '../core/util.js';
import { WALL_H } from './world.js';

const QB = new Float32Array(4), QT = new Float32Array(4), V = [0, 0, 0];
const HOVER = 9.2;

export class Boss {
  constructor(game) { this.game = game; this.reset(); }
  reset() {
    this.e = null; this.phase = 0; this.t = 0; this.pourOn = false; this.pourT = 0; this.volleyT = 3; this.addsT = 8;
    this.beamOn = false; this.beamT = 0; this.beamX = 0; this.beamY = 0; this.beamZ = 0; this.beamLen = 0;
    this.rainT = 3; this.dieT = 0; this.armA = [0, Math.PI]; this.puddleT = 0; this.streamLen = [0, 0];
    this.ladle = [[0, 0, 0], [0, 0, 0]]; this.pourAmt = [0, 0];
  }

  spawn() {
    const g = this.game;
    const e = g.enemies.spawn('heart', 0, WALL_H + 8, 0);
    e.intro = true; e.shielded = true; e.dying = false; e.yaw = 0;
    this.e = e; this.phase = 1; this.t = 0;
    g.emit('bossin', 0, HOVER, 0, 0, 0, 0, e);
    this.update(e, 0);
    return e;
  }

  ventsLeft() {
    if (!this.e) return 0;
    let n = 0; for (let i = 0; i < 4; i++) if (this.e.groups['vent' + i].alive) n++;
    return n;
  }

  onBreak(e, group) {
    const g = this.game;
    if (group.startsWith('vent')) {
      g.score += 600;
      g.emit('ventbreak', e.x, e.y, e.z, 0, 0, 0, e);
      g.hitstop = Math.max(g.hitstop, 0.08);
      if (this.ventsLeft() === 0) this.toPhase2(e);
    }
    if (group.startsWith('arm')) { g.score += 400; }
  }

  toPhase2(e) {
    const g = this.game;
    this.phase = 2; e.shielded = false;
    // blow the shell plates off
    const T = e.T;
    for (let i = 0; i < e.n; i++) {
      if (T.parts[i].group !== 'shell' || !e.attached[i]) continue;
      e.attached[i] = 0;
      const ox = e.pp[i * 3] - e.x, oz = e.pp[i * 3 + 2] - e.z, ol = Math.hypot(ox, oz) || 1;
      g.emit('detach', e.pp[i * 3], e.pp[i * 3 + 1], e.pp[i * 3 + 2], ox / ol * 9, 6, oz / ol * 9, e, i);
    }
    e.groups.shell.alive = false;
    g.emit('phase2', e.x, e.y, e.z, 0, 0, 0, e);
    this.beamT = -1.5; this.rainT = 2;
  }

  die(e) {
    if (e.dying) return;
    e.dying = true; this.dieT = 0; this.beamOn = false; this.pourOn = false;
    this.game.emit('bossdie', e.x, e.y, e.z, 0, 0, 0, e);
    this.game.hitstop = 0.15;
  }

  update(e, dt) {
    const g = this.game, p = g.player, w = g.world;
    this.t += dt;
    // ---- motion ----
    if (e.intro) {
      const k = clamp(this.t / 5, 0, 1);
      const kk = 1 - Math.pow(1 - k, 3);
      e.y = WALL_H + 8 + (HOVER - WALL_H - 8) * kk;
      if (k >= 1) { e.intro = false; g.emit('bossready', e.x, e.y, e.z, 0, 0, 0, e); }
    } else if (e.dying) {
      this.dieT += dt;
      e.y -= dt * (0.5 + this.dieT * 1.6);
      e.yaw += dt * (1 + this.dieT);
      if (Math.random() < dt * 9) {
        const a = Math.random() * 6.28;
        g.emit('explode', e.x + Math.cos(a) * 2.5, e.y + (Math.random() - 0.3) * 3, e.z + Math.sin(a) * 2.5, 1.2, 0, 0, e);
      }
      if (this.dieT > 3.2) {
        g.emit('bossdead', e.x, e.y, e.z, 0, 0, 0, e);
        g.enemies.kill(e, 0, -0.3, 0, 'boss');
        for (const o of g.enemies.list) if (o !== e && o.alive) g.enemies.kill(o, 0, 1, 0, 'boss');
        g.endRun('win');
        return;
      }
    } else {
      e.y = HOVER + Math.sin(this.t * 0.7) * 0.35;
    }
    const spin = e.dying ? 0 : this.phase === 2 ? 0.42 : 0.26;
    e.yaw += spin * dt;
    // the ladle arms orbit on their own
    const armSpeed = this.phase === 2 ? 0.5 : 0.36;
    this.armA[0] += armSpeed * dt; this.armA[1] += armSpeed * dt;

    // ---- attacks ----
    const live = !e.intro && !e.dying && p.alive && g.phase === 'play';
    if (live) {
      // pouring cycles
      this.pourT -= dt;
      if (this.pourT <= 0) {
        this.pourOn = !this.pourOn;
        this.pourT = this.pourOn ? (this.phase === 2 ? 6 : 5) : (this.phase === 2 ? 2.2 : 3.2);
        if (this.pourOn) g.emit('pourstart', e.x, e.y, e.z, 0, 0, 0, e);
      }
      // vent bolt fans
      this.volleyT -= dt;
      if (this.volleyT <= 0 && this.phase === 1) {
        this.volleyT = 3.4;
        // pick a living vent facing the player most
        let best = -1, bd = -2;
        for (let i = 0; i < 4; i++) {
          if (!e.groups['vent' + i].alive) continue;
          const vi = 6 + i;
          const dx = p.x - e.pp[vi * 3], dz = p.z - e.pp[vi * 3 + 2];
          const ox = e.pp[vi * 3] - e.x, oz = e.pp[vi * 3 + 2] - e.z;
          const d = (dx * ox + dz * oz) / ((Math.hypot(dx, dz) * Math.hypot(ox, oz)) || 1);
          if (d > bd) { bd = d; best = vi; }
        }
        if (best >= 0) this.fan(e, best, 5, 0.12);
      }
      // adds
      this.addsT -= dt;
      const adds = g.enemies.count - 1;
      if (this.addsT <= 0) {
        this.addsT = this.phase === 2 ? 8.5 : 10.5;
        if (adds < 6) {
          const n = this.phase === 2 ? 2 : 2;
          for (let i = 0; i < n; i++) g.director.spawnOne(this.phase === 2 && i === 0 ? 'hornet' : 'tick');
          if (this.phase === 1 && this.t > 25 && Math.random() < 0.5) g.director.spawnOne('welder');
        }
      }
      if (this.phase === 2) {
        // the beam: on and off, tracking with lag
        this.beamT += dt;
        if (!this.beamOn && this.beamT > 2.4) {
          this.beamOn = true; this.beamT = 0;
          this.beamX = p.x + (Math.random() - 0.5) * 8; this.beamY = p.y; this.beamZ = p.z + (Math.random() - 0.5) * 8;
          g.emit('beamon', e.x, e.y, e.z, 0, 0, 0, e);
        } else if (this.beamOn && this.beamT > 3.4) { this.beamOn = false; this.beamT = 0; g.emit('beamoff', 0, 0, 0, 0, 0, 0, e); }
        // slag rain
        this.rainT -= dt;
        if (this.rainT <= 0) {
          this.rainT = 2.1;
          const tt = 1.3;
          const ox = e.x, oy = e.y + 2, oz = e.z;
          const tx = p.x + p.vx * 0.8 + (Math.random() - 0.5) * 3, tz = p.z + p.vz * 0.8 + (Math.random() - 0.5) * 3;
          g.projectiles.spawn('glob', ox, oy, oz, (tx - ox) / tt, (p.y - oy + 0.5 * 22 * tt * tt) / tt, (tz - oz) / tt, 12, e);
        }
      }
    } else { this.beamOn = false; if (!live) this.pourOn = this.pourOn && !e.dying && !e.intro; }

    // ---- pose ----
    this.pose(e, dt);

    // ---- streams and the beam do damage ----
    for (let a = 0; a < 2; a++) {
      const on = this.pourOn && e.groups['arm' + a].alive && !e.intro && !e.dying;
      this.pourAmt[a] = damp(this.pourAmt[a], on ? 1 : 0, 5, dt || 0.016);
      const L = this.ladle[a];
      const gy = w.groundAt(L[0], L[2], L[1] - 0.5, 0.3);
      this.streamLen[a] = Math.max(0, L[1] - gy);
      this.streamGround = gy;
      if (this.pourAmt[a] > 0.6 && live) {
        const dx = p.x - L[0], dz = p.z - L[2];
        if (dx * dx + dz * dz < 1.35 * 1.35 && p.y < L[1]) g.hurtPlayer(32 * dt, L[0], p.y + 1, L[2], 'pour', true);
        // leave a trail of short puddles on the floor
        this.puddleT -= dt;
        if (this.puddleT <= 0 && gy > -1) { this.puddleT = 0.32; w.puddles.push({ x: L[0], y: gy, z: L[2], r: 1.35, t: 2.6, max: 2.6 }); }
      }
    }
    if (this.beamOn && live) {
      const k = 1 - Math.exp(-(this.beamT < 0.6 ? 1.2 : 2.3) * dt);
      this.beamX += (p.x - this.beamX) * k; this.beamY += (p.y - this.beamY) * k; this.beamZ += (p.z - this.beamZ) * k;
      const ei = 1;
      const ox = e.pp[ei * 3], oy = e.pp[ei * 3 + 1] - 0.4, oz = e.pp[ei * 3 + 2];
      let dx = this.beamX - ox, dy = this.beamY + 0.4 - oy, dz = this.beamZ - oz;
      const d = Math.hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
      let len = 60;
      if (w.raycast(ox, oy, oz, dx, dy, dz, 60, g.tmpHit)) len = g.tmpHit.t;
      this.beamO = [ox, oy, oz]; this.beamD = [dx, dy, dz]; this.beamLen = len;
      // player in the beam?
      const px = p.x - ox, py = p.y + 0.9 - oy, pz = p.z - oz;
      const tp = px * dx + py * dy + pz * dz;
      if (tp > 0 && tp < len + 0.5) {
        const cx = ox + dx * tp - p.x, cy = oy + dy * tp - (p.y + 0.9), cz = oz + dz * tp - p.z;
        if (cx * cx + cz * cz < 0.85 * 0.85 && Math.abs(cy) < 1.2) g.hurtPlayer(34 * dt, ox, oy, oz, 'beam', true);
      }
    }
  }

  fan(e, vi, n, spreadA) {
    const g = this.game, p = g.player;
    const ox = e.pp[vi * 3], oy = e.pp[vi * 3 + 1] + 0.8, oz = e.pp[vi * 3 + 2];
    const tx = p.x - ox, ty = p.y + 1 - oy, tz = p.z - oz;
    const base = Math.atan2(tx, tz), d = Math.hypot(tx, tz) || 1, pit = Math.atan2(ty, d);
    const sp = 20;
    for (let i = 0; i < n; i++) {
      const a = base + (i - (n - 1) / 2) * spreadA;
      g.projectiles.spawn('bolt', ox, oy, oz, Math.sin(a) * Math.cos(pit) * sp, Math.sin(pit) * sp, Math.cos(a) * Math.cos(pit) * sp, 7, e);
    }
    g.emit('volley', ox, oy, oz, 0, 0, 0, e);
  }

  pose(e, dt) {
    const T = e.T;
    eulerQuat(e.yaw, 0, 0, QB, 0);
    const set = (i, lx, ly, lz, yaw, pitch, roll) => {
      qRot(QB, 0, lx, ly, lz, V);
      e.pp[i * 3] = e.x + V[0]; e.pp[i * 3 + 1] = e.y + V[1]; e.pp[i * 3 + 2] = e.z + V[2];
      e.pc[i * 3] = e.pp[i * 3]; e.pc[i * 3 + 1] = e.pp[i * 3 + 1]; e.pc[i * 3 + 2] = e.pp[i * 3 + 2];
      eulerQuat(yaw, pitch, roll, QT, 0);
      qMul(QB, 0, QT, 0, e.pq, i * 4);
    };
    const open = this.phase === 2 ? 1 : 0;
    set(0, 0, 0, 0, this.t * 0.6, 0, 0); // core spins inside
    set(1, 0, -2.05, 0, this.t * 1.5, 0, 0); // eye
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + k * Math.PI / 2;
      set(2 + k, Math.sin(a) * 1.35, 0, Math.cos(a) * 1.35, a, 0, 0);
    }
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      set(6 + k, Math.sin(a) * 2.55, 0.55, Math.cos(a) * 2.55, a, -0.42, 0);
      // hit centre a bit up the stack
      qRot(QB, 0, Math.sin(a) * 2.75, 1.25, Math.cos(a) * 2.75, V);
      e.pc[(6 + k) * 3] = e.x + V[0]; e.pc[(6 + k) * 3 + 1] = e.y + V[1]; e.pc[(6 + k) * 3 + 2] = e.z + V[2];
    }
    set(10, 0, -0.55, 0, 0, 0, 0); // ring
    set(11, 0, 2.2, 0, 0, 0, 0); // cap
    // arms: from the ring out to a ladle, orbiting independently of the body
    for (let a = 0; a < 2; a++) {
      const ai = 12 + a * 2, li = ai + 1;
      const ang = this.armA[a];
      const r0 = 3.0, r1 = 8.2;
      const sx = e.x + Math.sin(ang) * r0, sy = e.y - 0.55, sz = e.z + Math.cos(ang) * r0;
      const ex = e.x + Math.sin(ang) * r1, ey = e.y - 2.2, ez = e.z + Math.cos(ang) * r1;
      e.pp[ai * 3] = sx; e.pp[ai * 3 + 1] = sy; e.pp[ai * 3 + 2] = sz;
      segQuat(sx, sy, sz, ex, ey, ez, 0, 1, 0, e.pq, ai * 4);
      e.pc[ai * 3] = sx; e.pc[ai * 3 + 1] = sy; e.pc[ai * 3 + 2] = sz;
      e.pb[ai * 3] = ex; e.pb[ai * 3 + 1] = ey; e.pb[ai * 3 + 2] = ez;
      // ladle tilts when pouring
      const tilt = this.pourAmt[a] * 0.9;
      e.pp[li * 3] = ex; e.pp[li * 3 + 1] = ey - 0.9; e.pp[li * 3 + 2] = ez;
      e.pc[li * 3] = ex; e.pc[li * 3 + 1] = ey - 0.9; e.pc[li * 3 + 2] = ez;
      eulerQuat(ang, 0, tilt, e.pq, li * 4);
      // the lip of the ladle, where slag falls from
      const lx = ex + Math.cos(ang) * 0.7 * tilt, lz = ez - Math.sin(ang) * 0.7 * tilt;
      this.ladle[a][0] = lx; this.ladle[a][1] = ey - 1.2; this.ladle[a][2] = lz;
      // stream
      const si = 19 + a;
      e.pp[si * 3] = lx; e.pp[si * 3 + 1] = ey - 1.2; e.pp[si * 3 + 2] = lz;
      eulerQuat(this.t * 3, 0, 0, e.pq, si * 4);
      const sw = this.pourAmt[a];
      e.pscl[si * 3] = sw; e.pscl[si * 3 + 1] = Math.max(0.001, this.streamLen[a]) * (sw > 0.02 ? 1 : 0); e.pscl[si * 3 + 2] = sw;
    }
    // cables up to the ceiling
    for (let k = 0; k < 3; k++) {
      const ci = 16 + k;
      const a = k * Math.PI * 2 / 3 + 0.5;
      const cx = e.x + Math.sin(a + e.yaw) * 0.8, cz = e.z + Math.cos(a + e.yaw) * 0.8, cy = e.y + 2.9;
      e.pp[ci * 3] = cx; e.pp[ci * 3 + 1] = cy; e.pp[ci * 3 + 2] = cz;
      eulerQuat(e.yaw, 0, 0, e.pq, ci * 4);
      e.pscl[ci * 3 + 1] = Math.max(0.01, WALL_H + 2 - cy);
    }
    e.cx = e.x; e.cy = e.y - 0.5; e.cz = e.z;
  }
}
