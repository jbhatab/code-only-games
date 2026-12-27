// The ball and the hoop: free flight with gravity, a torus rim, the glass, the pole,
// a verlet net that catches and swings, the concrete, the fences and the athletes' bodies.
import * as THREE from 'three';
import { V3, Q, clamp } from './util.js';
import { RIM, BALL_R, BOARD, WALL, G } from './config.js';

const SUB = 4;
const _n = new V3(), _k = new V3(), _t = new V3(), _a = new V3(), _q = new Q();

export const NET_ROWS = 5;   // knot rows below the rim
export const NET_COLS = 12;
const NET_LEN = 0.44;

export class Net {
  constructor() {
    const n = (NET_ROWS + 1) * NET_COLS;
    this.n = n;
    this.p = new Float32Array(n * 3);
    this.o = new Float32Array(n * 3);
    this.rest = new Float32Array(n * 3);
    const cons = [];
    for (let r = 0; r <= NET_ROWS; r++) {
      const f = r / NET_ROWS;
      const rad = RIM.r * (1 - f) + 0.135 * f - Math.sin(f * Math.PI) * 0.01;
      const y = RIM.y - 0.01 - f * NET_LEN;
      for (let c = 0; c < NET_COLS; c++) {
        const ang = (c + 0.5 * r) / NET_COLS * Math.PI * 2;
        const i = (r * NET_COLS + c) * 3;
        this.rest[i] = RIM.x + Math.cos(ang) * rad;
        this.rest[i + 1] = y;
        this.rest[i + 2] = RIM.z + Math.sin(ang) * rad;
      }
    }
    this.p.set(this.rest);
    this.o.set(this.rest);
    const idx = (r, c) => r * NET_COLS + ((c % NET_COLS) + NET_COLS) % NET_COLS;
    for (let r = 0; r < NET_ROWS; r++) {
      for (let c = 0; c < NET_COLS; c++) {
        cons.push(idx(r, c), idx(r + 1, c), 1);
        cons.push(idx(r, c), idx(r + 1, c - 1), 1);
      }
    }
    for (let r = 1; r <= NET_ROWS; r++) for (let c = 0; c < NET_COLS; c++) cons.push(idx(r, c), idx(r, c + 1), 0.25);
    this.cons = new Int32Array(cons.length / 3 * 2);
    this.stiff = new Float32Array(cons.length / 3);
    this.len = new Float32Array(cons.length / 3);
    for (let k = 0; k < cons.length / 3; k++) {
      const a = cons[k * 3], b = cons[k * 3 + 1];
      this.cons[k * 2] = a; this.cons[k * 2 + 1] = b;
      this.stiff[k] = cons[k * 3 + 2];
      const dx = this.rest[a * 3] - this.rest[b * 3], dy = this.rest[a * 3 + 1] - this.rest[b * 3 + 1], dz = this.rest[a * 3 + 2] - this.rest[b * 3 + 2];
      this.len[k] = Math.sqrt(dx * dx + dy * dy + dz * dz) * (k < NET_ROWS * NET_COLS * 2 ? 1.0 : 1.0);
    }
    this.cordCount = NET_ROWS * NET_COLS * 2;
    this.energy = 0;
    this.shake = 0;
  }

  // returns how much the net pushed the ball (for drag)
  step(dt, ball, wind) {
    const p = this.p, o = this.o, n = this.n;
    const gdt = 9.81 * dt * dt;
    let e = 0;
    for (let i = NET_COLS; i < n; i++) {
      const k = i * 3;
      const vx = (p[k] - o[k]) * 0.975, vy = (p[k + 1] - o[k + 1]) * 0.975, vz = (p[k + 2] - o[k + 2]) * 0.975;
      e += vx * vx + vy * vy + vz * vz;
      o[k] = p[k]; o[k + 1] = p[k + 1]; o[k + 2] = p[k + 2];
      p[k] += vx + wind * dt * dt * 0.6; p[k + 1] += vy - gdt; p[k + 2] += vz;
    }
    this.energy = e;
    // rim shake moves the top knots a little
    if (this.shake > 0) {
      this.shake *= 0.86;
      for (let c = 0; c < NET_COLS; c++) {
        const k = c * 3;
        p[k + 1] = this.rest[k + 1] + Math.sin(this.shake * 40 + c) * this.shake * 0.01;
      }
    }
    let push = 0;
    const bx = ball.pos.x, by = ball.pos.y, bz = ball.pos.z;
    const near = Math.abs(bx - RIM.x) < 0.5 && Math.abs(bz - RIM.z) < 0.5 && by > RIM.y - 0.8 && by < RIM.y + 0.3;
    const R = BALL_R + 0.012;
    for (let it = 0; it < 4; it++) {
      const C = this.cons, L = this.len, S = this.stiff;
      for (let k = 0; k < L.length; k++) {
        const a = C[k * 2] * 3, b = C[k * 2 + 1] * 3;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        // cords only pull (they go slack), the ring links hold the shape softly
        let diff = (d - L[k]) / d;
        if (S[k] >= 1 && diff < 0) diff *= 0.1;
        diff *= S[k] * 0.5;
        const wa = a < NET_COLS * 3 ? 0 : 1, wb = b < NET_COLS * 3 ? 0 : 1;
        const ws = wa + wb;
        if (ws === 0) continue;
        const fa = diff * (wa / ws) * 2, fb = diff * (wb / ws) * 2;
        p[a] += dx * fa; p[a + 1] += dy * fa; p[a + 2] += dz * fa;
        p[b] -= dx * fb; p[b + 1] -= dy * fb; p[b + 2] -= dz * fb;
      }
      if (near) {
        for (let i = NET_COLS; i < n; i++) {
          const k = i * 3;
          const dx = p[k] - bx, dy = p[k + 1] - by, dz = p[k + 2] - bz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1e-6;
            const m = (R - d) / d;
            p[k] += dx * m; p[k + 1] += dy * m; p[k + 2] += dz * m;
            push += R - d;
          }
        }
      }
    }
    return push;
  }

  reset() { this.p.set(this.rest); this.o.set(this.rest); }
}

export class Ball {
  constructor() {
    this.pos = new V3(0, 1, 6);
    this.vel = new V3();
    this.spin = new V3();     // angular velocity
    this.quat = new Q();
    this.state = 'held';      // held | flight | loose | dead
    this.holder = null;
    this.shooter = null;
    this.shot = null;
    this.prevY = 1;
    this.touchedRim = false;
    this.madeShot = false;
    this.lastTouch = null;
    this.events = [];
    this.flightT = 0;
    this.net = new Net();
    this.groundT = 0;
  }

  release(vel, spin) {
    this.holder = null;
    this.state = 'flight';
    this.vel.copy(vel);
    if (spin) this.spin.copy(spin);
    this.flightT = 0;
    this.touchedRim = false;
    this.touchedAny = false;
    this.blockedFrom = null;
    this.madeShot = false;
  }

  // free physics. bodies: array of {pos, top, r} capsules
  step(dt, bodies, game) {
    this.events.length = 0;
    const h = dt / SUB;
    if (this.state === 'held') {
      this.net.step(dt, this, game.wind);
      this.prevY = this.pos.y;
      return;
    }
    this.flightT += dt;
    for (let s = 0; s < SUB; s++) {
      this.prevY = this.pos.y;
      const py = this.pos.y, px = this.pos.x, pz = this.pos.z;
      this.vel.y -= G * h;
      this.pos.addScaledVector(this.vel, h);
      this.collideRim(h);
      this.collideBoard();
      this.collidePole();
      this.collideFloor(h);
      this.collideWalls();
      if (bodies) this.collideBodies(bodies);
      // through the hoop, going down, from above
      if (!this.madeShot && py >= RIM.y && this.pos.y < RIM.y && this.vel.y < 0) {
        const dx = this.pos.x - RIM.x, dz = this.pos.z - RIM.z;
        if (dx * dx + dz * dz < (RIM.r - 0.03) * (RIM.r - 0.03)) {
          this.madeShot = true;
          this.events.push({ type: 'score', clean: !this.touchedRim });
        }
      }
    }
    const push = this.net.step(dt, this, game.wind);
    if (push > 0) {
      // the net grabs the ball: drag proportional to how far it was pushed
      const k = clamp(push * 2.2, 0, 0.35);
      this.vel.x *= 1 - k * 1.2; this.vel.z *= 1 - k * 1.2; this.vel.y *= 1 - k * 0.5;
      if (push > 0.02 && !this._swished) { this.events.push({ type: 'net', amt: push }); this._swished = true; }
    } else this._swished = false;
    // spin
    const w = this.spin.length();
    if (w > 1e-4) {
      _q.setFromAxisAngle(_a.copy(this.spin).divideScalar(w), w * dt);
      this.quat.premultiply(_q);
    }
    if (this.pos.y < BALL_R + 0.01 && Math.abs(this.vel.y) < 0.6) this.groundT += dt; else this.groundT = 0;
  }

  collideRim(h) {
    const qx = this.pos.x - RIM.x, qz = this.pos.z - RIM.z;
    const hd = Math.hypot(qx, qz);
    if (Math.abs(this.pos.y - RIM.y) > 0.3 || Math.abs(hd - RIM.r) > 0.3) return;
    const ux = hd > 1e-6 ? qx / hd : 1, uz = hd > 1e-6 ? qz / hd : 0;
    _k.set(RIM.x + ux * RIM.r, RIM.y, RIM.z + uz * RIM.r);
    _n.copy(this.pos).sub(_k);
    const d = _n.length();
    const minD = BALL_R + RIM.tube;
    if (d < minD && d > 1e-6) {
      _n.divideScalar(d);
      this.pos.copy(_k).addScaledVector(_n, minD);
      const vn = this.vel.dot(_n);
      if (vn < 0) {
        const e = 0.56;
        this.vel.addScaledVector(_n, -(1 + e) * vn);
        // friction and spin kill some tangential speed
        _t.copy(this.vel).addScaledVector(_n, -this.vel.dot(_n));
        this.vel.addScaledVector(_t, -0.12);
        this.spin.multiplyScalar(0.6);
        this.touchedRim = true;
        if (-vn > 0.35) this.events.push({ type: 'rim', amt: -vn });
        this.net.shake = Math.min(1, this.net.shake + -vn * 0.15);
      }
    }
    // the bracket behind the rim
    const bz = RIM.z - RIM.r - 0.08;
    if (Math.abs(this.pos.x) < 0.12 && this.pos.z < bz + BALL_R && this.pos.z > BOARD.z && Math.abs(this.pos.y - RIM.y + 0.02) < BALL_R) {
      if (this.vel.y < 0 && this.pos.y > RIM.y - 0.02) { this.pos.y = RIM.y - 0.02 + BALL_R; this.vel.y *= -0.4; }
    }
  }

  collideBoard() {
    const minX = -BOARD.w / 2, maxX = BOARD.w / 2, minY = BOARD.bottom, maxY = BOARD.bottom + BOARD.h;
    const minZ = BOARD.z - BOARD.thick, maxZ = BOARD.z;
    const cx = clamp(this.pos.x, minX, maxX), cy = clamp(this.pos.y, minY, maxY), cz = clamp(this.pos.z, minZ, maxZ);
    _n.set(this.pos.x - cx, this.pos.y - cy, this.pos.z - cz);
    const d = _n.length();
    if (d < BALL_R) {
      if (d < 1e-6) _n.set(0, 0, 1); else _n.divideScalar(d);
      this.pos.set(cx, cy, cz).addScaledVector(_n, BALL_R);
      const vn = this.vel.dot(_n);
      if (vn < 0) {
        this.vel.addScaledVector(_n, -(1 + 0.62) * vn);
        _t.copy(this.vel).addScaledVector(_n, -this.vel.dot(_n));
        this.vel.addScaledVector(_t, -0.08);
        if (-vn > 0.4) this.events.push({ type: 'board', amt: -vn });
      }
    }
  }

  collidePole() {
    const px = 0, pz = -1.4, r = 0.11;
    if (this.pos.y > 3.4) return;
    const dx = this.pos.x - px, dz = this.pos.z - pz;
    const d = Math.hypot(dx, dz);
    if (d < r + BALL_R && d > 1e-6) {
      const nx = dx / d, nz = dz / d;
      this.pos.x = px + nx * (r + BALL_R); this.pos.z = pz + nz * (r + BALL_R);
      const vn = this.vel.x * nx + this.vel.z * nz;
      if (vn < 0) {
        this.vel.x -= 1.5 * vn * nx; this.vel.z -= 1.5 * vn * nz;
        if (-vn > 0.5) this.events.push({ type: 'pole', amt: -vn });
      }
    }
  }

  collideFloor(h) {
    if (this.pos.y < BALL_R) {
      this.pos.y = BALL_R;
      if (this.vel.y < 0) {
        const vy = -this.vel.y;
        this.vel.y = vy * 0.78;
        if (vy < 0.25) this.vel.y = 0;
        // friction: horizontal speed couples into roll
        this.vel.x *= 0.92; this.vel.z *= 0.92;
        if (vy > 0.5) this.events.push({ type: 'bounce', amt: vy });
      }
      // rolling: spin matches travel
      this.spin.set(this.vel.z / BALL_R, this.spin.y * 0.9, -this.vel.x / BALL_R);
      if (this.vel.y === 0) { this.vel.x *= 1 - 0.6 * h; this.vel.z *= 1 - 0.6 * h; }
    }
  }

  collideWalls() {
    const r = BALL_R;
    if (this.pos.x < WALL.minX + r) { this.pos.x = WALL.minX + r; if (this.vel.x < 0) { this.vel.x *= -0.5; this.events.push({ type: 'fence', amt: Math.abs(this.vel.x) }); } }
    if (this.pos.x > WALL.maxX - r) { this.pos.x = WALL.maxX - r; if (this.vel.x > 0) { this.vel.x *= -0.5; this.events.push({ type: 'fence', amt: Math.abs(this.vel.x) }); } }
    if (this.pos.z < WALL.minZ + r) { this.pos.z = WALL.minZ + r; if (this.vel.z < 0) { this.vel.z *= -0.5; this.events.push({ type: 'fence', amt: Math.abs(this.vel.z) }); } }
    if (this.pos.z > WALL.maxZ - r) { this.pos.z = WALL.maxZ - r; if (this.vel.z > 0) { this.vel.z *= -0.5; this.events.push({ type: 'fence', amt: Math.abs(this.vel.z) }); } }
  }

  collideBodies(bodies) {
    for (const b of bodies) {
      // vertical capsule from b.lo to b.hi
      const y = clamp(this.pos.y, b.lo, b.hi);
      const dx = this.pos.x - b.x, dy = this.pos.y - y, dz = this.pos.z - b.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const m = b.r + BALL_R;
      if (d < m && d > 1e-6) {
        const nx = dx / d, ny = dy / d, nz = dz / d;
        this.pos.x = b.x + nx * m; this.pos.y = y + ny * m; this.pos.z = b.z + nz * m;
        const rvx = this.vel.x - b.vx, rvz = this.vel.z - b.vz;
        const vn = rvx * nx + this.vel.y * ny + rvz * nz;
        if (vn < 0) {
          this.vel.x -= 1.35 * vn * nx; this.vel.y -= 1.35 * vn * ny; this.vel.z -= 1.35 * vn * nz;
          this.lastTouch = b.ath;
        }
      }
    }
  }
}

// launch velocity from p0 to hit target with a given launch angle (radians above horizontal)
export function solveLaunch(out, p0, target, angle) {
  const dx = target.x - p0.x, dz = target.z - p0.z;
  const d = Math.hypot(dx, dz);
  const hgt = target.y - p0.y;
  const c = Math.cos(angle), t = Math.tan(angle);
  const denom = 2 * c * c * (d * t - hgt);
  if (denom <= 0.01) { angle += 0.15; return solveLaunch(out, p0, target, angle); }
  const v = Math.sqrt(G * d * d / denom);
  const vh = v * c;
  out.set(dx / (d || 1) * vh, v * Math.sin(angle), dz / (d || 1) * vh);
  return v;
}

// a launch that peaks `above` meters over the target and drops into it from overhead
export function apexLaunch(out, p0, target, above) {
  const dx = target.x - p0.x, dz = target.z - p0.z;
  const d = Math.hypot(dx, dz);
  const top = Math.max(p0.y + 0.1, target.y + above);
  const vy = Math.sqrt(2 * G * (top - p0.y));
  const t = vy / G + Math.sqrt(2 * (top - target.y) / G);
  const vh = d / t;
  out.set(dx / (d || 1) * vh, vy, dz / (d || 1) * vh);
  return t;
}
