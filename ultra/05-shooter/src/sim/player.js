// The diver: fast ground movement, double jump, short dash with a sliver of invulnerability, momentum slide.
// Health is suit temperature: hits heat you up, coolant brings you down, 100 is meltdown.

import { clamp, wrapAngle } from '../core/util.js';

export const MOVE = {
  speed: 9.4, accel: 78, friction: 11, airAccel: 30, airSpeed: 9.4,
  jump: 8.2, airJump: 8.0, grav: 23, fallMax: 40,
  dashSpeed: 27, dashTime: 0.15, dashExit: 11.5, dashCharges: 2, dashRecharge: 1.05,
  slideBoost: 13.8, slideTime: 0.85, slideFriction: 1.6, standH: 1.8, crouchH: 1.05,
  eyeStand: 1.62, eyeCrouch: 0.92,
};

export class Player {
  constructor() { this.reset(0, 0, 0, 0); }
  reset(x, y, z, yaw) {
    this.x = x; this.y = y; this.z = z; this.vx = 0; this.vy = 0; this.vz = 0;
    this.r = 0.42; this.h = MOVE.standH; this.yaw = yaw; this.pitch = 0;
    this.grounded = true; this.ground = null; this.inSlag = false;
    this.airJumps = 1; this.coyote = 0; this.jumpBuffer = 0;
    this.dashT = 0; this.dashCharges = MOVE.dashCharges; this.dashCd = 0; this.dashDX = 0; this.dashDZ = 0;
    this.slideT = 0; this.sliding = false; this.crouch = false; this.slideQueued = false;
    this.temp = 0; this.alive = true; this.hurtT = 9; this.invuln = 0; this.slagCd = 0;
    this.eye = MOVE.eyeStand; this.landV = 0; this.landed = false;
    this.stepDist = 0; this.speedH = 0; this.airT = 0; this.padT = 0;
    this.assistTarget = null; this.assistPart = -1;
    this.kills = 0; this.dashes = 0; this.slides = 0; this.jumps = 0;
  }

  forward(out) { out[0] = -Math.sin(this.yaw) * Math.cos(this.pitch); out[1] = Math.sin(this.pitch); out[2] = -Math.cos(this.yaw) * Math.cos(this.pitch); return out; }

  update(input, dt, game) {
    const w = game.world;
    // look
    this.yaw = wrapAngle(this.yaw - input.lookDX);
    this.pitch = clamp(this.pitch - input.lookDY, -1.45, 1.45);
    if (input.assist) this.assist(game, dt, input);

    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    let mx = input.moveX, my = input.moveY;
    const ml = Math.hypot(mx, my);
    if (ml > 1) { mx /= ml; my /= ml; }
    let wx = fx * my + rx * mx, wz = fz * my + rz * mx;
    const wl = Math.hypot(wx, wz);

    this.dashCd -= dt; this.invuln -= dt; this.slagCd -= dt; this.hurtT += dt; this.padT -= dt;
    if (this.dashCharges < MOVE.dashCharges) {
      this.dashRe = (this.dashRe || 0) + dt;
      if (this.dashRe >= MOVE.dashRecharge) { this.dashRe = 0; this.dashCharges++; }
    }
    this.landed = false;

    // dash
    if (input.dash && this.dashCharges > 0 && this.dashCd <= 0) {
      this.dashCharges--; this.dashCd = 0.22; this.dashT = MOVE.dashTime; this.dashes++;
      if (wl > 0.1) { this.dashDX = wx / wl; this.dashDZ = wz / wl; } else { this.dashDX = fx; this.dashDZ = fz; }
      this.invuln = Math.max(this.invuln, 0.18);
      this.sliding = false;
      game.emit('dash', this.x, this.y, this.z, this.dashDX, 0, this.dashDZ, null);
    }
    // jump buffer and coyote time
    if (input.jump) this.jumpBuffer = 0.12; else this.jumpBuffer -= dt;
    if (this.grounded) { this.coyote = 0.1; this.airJumps = 1; this.airT = 0; } else { this.coyote -= dt; this.airT += dt; }

    // slide / crouch
    this.speedH = Math.hypot(this.vx, this.vz);
    if (input.slide) this.slideQueued = true;
    if (!input.slideHeld && !input.slide) this.slideQueued = this.slideQueued && !this.grounded && this.airT < 0.6;
    if (this.slideQueued && this.grounded && !this.sliding && this.dashT <= 0) {
      this.slideQueued = false;
      if (this.speedH > 4) {
        this.sliding = true; this.slideT = MOVE.slideTime; this.slides++;
        const sp = Math.max(this.speedH + 2.5, MOVE.slideBoost);
        const dx = this.speedH > 0.1 ? this.vx / this.speedH : fx, dz = this.speedH > 0.1 ? this.vz / this.speedH : fz;
        this.vx = dx * sp; this.vz = dz * sp;
        game.emit('slide', this.x, this.y, this.z, dx, 0, dz, null);
      }
    }
    if (this.sliding) {
      this.slideT -= dt;
      if (this.slideT <= 0 || !this.grounded || this.speedH < 3) {
        if (this.grounded || this.slideT <= 0) this.sliding = false;
      }
    }
    this.crouch = this.sliding || (input.slideHeld && this.grounded && !this.sliding && this.speedH <= 4.5);
    const wantH = this.crouch ? MOVE.crouchH : MOVE.standH;
    if (wantH > this.h) {
      // stand up only with head room
      if (w.headRoom(this, this.y) && this.roomAbove(w, wantH)) this.h = wantH;
    } else this.h = wantH;

    // jumping
    if (this.jumpBuffer > 0) {
      if (this.coyote > 0) {
        this.vy = MOVE.jump; this.grounded = false; this.coyote = 0; this.jumpBuffer = 0; this.jumps++;
        if (this.sliding) { this.sliding = false; this.vx *= 1.05; this.vz *= 1.05; }
        game.emit('jump', this.x, this.y, this.z, 0, 0, 0, null);
      } else if (this.airJumps > 0) {
        this.airJumps--; this.jumpBuffer = 0; this.jumps++;
        this.vy = MOVE.airJump;
        // redirect toward the stick, keeping speed
        if (wl > 0.1) {
          const sp = Math.max(Math.hypot(this.vx, this.vz), MOVE.airSpeed * 0.85);
          this.vx = wx / wl * sp; this.vz = wz / wl * sp;
        }
        game.emit('djump', this.x, this.y, this.z, 0, 0, 0, null);
      }
    }

    // horizontal acceleration
    if (this.dashT > 0) {
      this.dashT -= dt;
      this.vx = this.dashDX * MOVE.dashSpeed; this.vz = this.dashDZ * MOVE.dashSpeed;
      this.vy = Math.max(this.vy, -1);
      if (this.dashT <= 0) { this.vx = this.dashDX * MOVE.dashExit; this.vz = this.dashDZ * MOVE.dashExit; }
    } else if (this.sliding) {
      const f = Math.max(0, 1 - MOVE.slideFriction * dt);
      this.vx *= f; this.vz *= f;
      // light steering
      if (wl > 0.1) { this.vx += wx / wl * 6 * dt; this.vz += wz / wl * 6 * dt; }
    } else if (this.grounded) {
      const maxS = (this.crouch ? 4.2 : MOVE.speed);
      const tvx = wx * maxS, tvz = wz * maxS;
      if (wl > 0.05) {
        // accelerate toward the wish velocity; above it (from a slide or dash) bleed off gently
        const over = this.speedH > maxS + 0.5;
        const acc = over ? 22 : MOVE.accel;
        let dvx = tvx - this.vx, dvz = tvz - this.vz;
        const dl = Math.hypot(dvx, dvz), m = acc * dt;
        if (dl > m) { dvx *= m / dl; dvz *= m / dl; }
        this.vx += dvx; this.vz += dvz;
      } else {
        const sp = this.speedH, drop = Math.max(sp, 3) * MOVE.friction * dt;
        const ns = Math.max(0, sp - drop);
        if (sp > 0) { this.vx *= ns / sp; this.vz *= ns / sp; }
      }
    } else {
      // air control: steer toward the stick without exceeding current or air speed
      if (wl > 0.05) {
        const cur = Math.hypot(this.vx, this.vz);
        this.vx += wx * MOVE.airAccel * dt; this.vz += wz * MOVE.airAccel * dt;
        const lim = Math.max(cur, MOVE.airSpeed);
        const nsp = Math.hypot(this.vx, this.vz);
        if (nsp > lim) { this.vx *= lim / nsp; this.vz *= lim / nsp; }
      }
    }

    // gravity
    if (this.dashT <= 0) this.vy = Math.max(this.vy - MOVE.grav * dt, -MOVE.fallMax);
    const prevVy = this.vy;
    const wasG = this.grounded;
    w.moveActor(this, dt, 0.55);
    if (!wasG && this.grounded) {
      this.landed = true; this.landV = -prevVy;
      if (this.slideQueued || (input.slideHeld && this.speedH > 6)) { this.slideQueued = true; }
      game.emit('land', this.x, this.y, this.z, clamp(-prevVy / 20, 0, 1), 0, 0, null);
    }
    // footsteps
    this.speedH = Math.hypot(this.vx, this.vz);
    if (this.grounded && !this.sliding && this.speedH > 2) {
      this.stepDist += this.speedH * dt;
      if (this.stepDist > 2.3) { this.stepDist = 0; game.emit('pstep', this.x, this.y, this.z, this.speedH, 0, 0, this.ground); }
    }

    // jump pads
    for (const p of w.pads) {
      if (this.padT > 0) break;
      const dx = this.x - p.x, dz = this.z - p.z;
      if (dx * dx + dz * dz < p.r * p.r && Math.abs(this.y - p.y) < 0.4) {
        this.vx = p.vx + this.vx * 0.3; this.vy = p.vy; this.vz = p.vz + this.vz * 0.3; this.grounded = false; this.padT = 0.5;
        this.airJumps = 1; this.sliding = false;
        game.emit('pad', p.x, p.y, p.z, 0, 0, 0, null);
      }
    }

    // slag: burn and bounce out
    if (this.inSlag || w.puddleAt(this.x, this.y, this.z)) {
      const pit = this.inSlag;
      if (this.slagCd <= 0) {
        this.slagCd = 0.5;
        game.hurtPlayer(pit ? 12 : 5, this.x, this.y - 0.5, this.z, 'slag', true);
      }
      if (pit) {
        this.vy = 11.5; this.grounded = false; this.airJumps = 1;
        // nudge toward the nearest safe floor (out of the pit or channel)
        const ax = Math.abs(this.x), az = Math.abs(this.z);
        if (ax < 5.5 && az < 5.5) { const l = Math.hypot(this.x, this.z) || 1; this.vx = this.x / l * 6; this.vz = this.z / l * 6; }
        else if (ax < 1.6) { this.vx = (this.x >= 0 ? 1 : -1) * 5; }
        else if (az < 1.6) { this.vz = (this.z >= 0 ? 1 : -1) * 5; }
        game.emit('slagbounce', this.x, this.y, this.z, 0, 0, 0, null);
      }
    }

    // cooling: after a few quiet seconds the suit sheds heat
    if (this.hurtT > 4 && this.temp > 0) this.temp = Math.max(0, this.temp - 3.5 * dt);
    const eyeT = this.crouch ? MOVE.eyeCrouch : MOVE.eyeStand;
    this.eye += (eyeT - this.eye) * (1 - Math.exp(-14 * dt));
  }

  roomAbove(w, h) {
    const r = this.r;
    for (const b of w.boxes) {
      if (!b.solid) continue;
      if (this.x + r <= b.x0 || this.x - r >= b.x1 || this.z + r <= b.z0 || this.z - r >= b.z1) continue;
      if (b.y0 >= this.y + this.h - 0.01 && b.y0 < this.y + h) return false;
    }
    return true;
  }

  // touch aim assist: slow the look over machines and draw the aim gently toward the nearest one
  assist(game, dt, input) {
    const c = game.assistCandidate(this, 0.16, 38);
    this.assistTarget = c ? c.e : null; this.assistPart = c ? c.part : -1;
    if (!c) return;
    const want = Math.atan2(-(c.x - this.ex), -(c.z - this.ez));
    const dh = Math.hypot(c.x - this.ex, c.z - this.ez);
    const wantP = Math.atan2(c.y - this.ey, dh);
    const dy = wrapAngle(want - this.yaw), dp = wantP - this.pitch;
    // stronger pull when the player is steering (rotation assist) and while moving
    const moving = Math.abs(input.moveX) + Math.abs(input.moveY) > 0.2 || input.lookActive;
    const k = (moving ? 5.5 : 2.5) * dt;
    this.yaw = wrapAngle(this.yaw + dy * Math.min(1, k));
    this.pitch = clamp(this.pitch + dp * Math.min(1, k * 0.8), -1.45, 1.45);
  }

  get ex() { return this.x; }
  get ey() { return this.y + this.eye; }
  get ez() { return this.z; }
}
