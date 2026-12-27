// The race itself: six cars, the storm clock, checkpoints, positions,
// recoveries, the finish, and the ghost of your best run. Pure simulation,
// no drawing; it runs in fixed ticks.
import { Car, collideCars } from './car.js';
import { Driver, line, speedProfile } from './ai.js';
import { track, STEP, FINISH_RUNOFF } from './track.js';
import { safeStorage, clamp } from './util.js';

export const PLAYER = 5;
export const NAMES = ['Vela', 'Okonkwo', 'Haraldsen', 'Moreau', 'Tanaka', 'You'];
const SKILL = [0.942, 0.935, 0.927, 0.918, 0.908];
const GHOST_EVERY = 2;
export const GRID0 = 58;
const store = safeStorage();

export class Race {
  constructor() {
    this.cars = [];
    this.drivers = [];
    for (let i = 0; i < 6; i++) {
      const c = new Car(i);
      this.cars.push(c);
      this.drivers.push(new Driver(c, i === PLAYER ? 1.0 : SKILL[i]));
    }
    this.botDriver = this.drivers[PLAYER];
    this.botDriver.skill = 1.0;
    this.events = [];
    this.finishS = track.length - FINISH_RUNOFF;
    // reference pace from the racing line, for the storm clock
    const v = line.v;
    this.refT = new Float32Array(track.N);
    let t = 0;
    for (let i = 1; i < track.N; i++) { t += STEP / Math.max(8, v[i] * 0.93); this.refT[i] = t; }
    this.ghostBuf = new Float32Array(20000 * 7);
    this.best = this.loadBest();
    this.hitWorld = (car, v, kind) => this.onHit(car, v, kind);
    this.hitCars = (a, v, kind, b) => { this.onHit(a, v, kind); if (b) this.onHit(b, v, kind); };
    this.cmp = (a, b) => {
      const A = this.cars[a], B = this.cars[b];
      if (A.finished && B.finished) return A.finished - B.finished;
      if (A.finished) return -1;
      if (B.finished) return 1;
      return B.s - A.s;
    };
    this.reset();
  }

  reset() {
    const c = this.cars;
    for (let i = 0; i < 6; i++) {
      // two wide grid, the player starts at the back
      const row = i;
      const side = i % 2 === 0 ? -2.1 : 2.1;
      c[i].placeOnTrack(GRID0 - row * 7, side);
      c[i].finished = 0;
      c[i].resetT = 0;
      c[i].stuckT = 0;
      c[i].safeS = c[i].s;
      c[i].lastHit = 0;
      c[i].hangT = 0; c[i].noProgT = 0; c[i].bestS = c[i].s;
      this.drivers[i].stuckT = 0;
      this.drivers[i].hbT = 0;
      this.drivers[i].side = 0;
      this.drivers[i].vCap = -1;
      this.drivers[i].sideFix = null;
    }
    this.phase = 'grid';
    this.count = 3.4;
    this.t = 0;
    this.elapsed = 0; // seconds since the start was pressed, countdown included
    this.clock = this.clockFor(0, this.cpSeg(0)) + 12;
    this.cp = 0;
    this.order = [0, 1, 2, 3, 4, 5];
    this.pos = 6;
    this.prevPos = 6;
    this.finishT = 0;
    this.finishPos = 0;
    this.overT = 0;
    this.result = '';
    this.stats = { top: 0, air: 0, drift: 0, passes: 0, resets: 0, hits: 0 };
    this.ghostN = 0;
    this.ghostTick = 0;
    this.events.length = 0;
    this.splits = [];
    this.driftRun = 0;
  }

  start() {
    if (this.phase === 'grid') this.phase = 'countdown';
  }

  cpSeg(k) {
    const a = k === 0 ? 0 : track.checkpoints[k - 1];
    const b = k < track.checkpoints.length ? track.checkpoints[k] : this.finishS;
    return [a, b];
  }
  clockFor(k, seg) {
    const a = this.refT[Math.min(track.N - 1, Math.round(seg[0] / STEP))];
    const b = this.refT[Math.min(track.N - 1, Math.round(seg[1] / STEP))];
    return (b - a) * 1.16 + 3;
  }

  emit(type, data) { this.events.push(Object.assign({ type }, data)); }

  get player() { return this.cars[PLAYER]; }

  tick(dt, input) {
    const cars = this.cars;
    const P = this.player;
    if (this.phase !== 'grid' && this.phase !== 'over') this.elapsed += dt;
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.count);
      this.count -= dt;
      const after = Math.ceil(this.count);
      if (after !== before && after > 0) this.emit('count', { n: after });
      if (this.count <= 0) { this.phase = 'racing'; this.emit('go', {}); }
    } else if (this.phase === 'racing' || this.phase === 'finished') {
      this.t += dt;
    }
    const racing = this.phase !== 'countdown' && this.phase !== 'grid';
    // controls
    for (let i = 0; i < 6; i++) {
      const c = cars[i];
      if (!racing) {
        c.input.steer = 0; c.input.throttle = 0; c.input.brake = 1; c.input.handbrake = 0;
        c.hold = true;
        if (i === PLAYER && input) { // let the engine rev on the line
          c.revIn = input.throttle;
        }
        continue;
      }
      c.hold = false;
      if (c.finished) {
        // cool down: ease off past the line and park to one side, spread out
        const d = this.drivers[i];
        const past = c.s - this.finishS;
        let rank = 0;
        for (let j = 0; j < 6; j++) if (cars[j].finished && cars[j].finished < c.finished) rank++;
        d.vCap = Math.max(0, 16 - (past + rank * 12) * 0.11); // later finishers park behind
        d.sideFix = i === PLAYER ? 1.2 : -3.4; // rivals line up on the left, the camera looks from the right
        d.drive(dt, cars, c.input, false);
        if (d.vCap < 0.5) { c.input.throttle = 0; c.input.brake = 1; }
        c.input.handbrake = 0;
        continue;
      }
      if (i === PLAYER) {
        if (input) { input.apply(c); }
      } else {
        // rubber band: rivals far ahead ease off, rivals far behind push on
        const gap = c.s - P.s;
        const d = this.drivers[i];
        // and everyone finds a little more pace as the mountain gets harder
        d.rubber = clamp(1 - gap / 5000, 0.96, 1.015) * (1 + 0.012 * clamp(c.s / track.length, 0, 1));
        d.drive(dt, cars, c.input, false);
      }
    }
    for (const c of cars) {
      c.step(dt);
      c.collideWorld(dt, this.hitWorld);
    }
    collideCars(cars, this.hitCars);
    for (const c of cars) {
      if (c.landed > 0) {
        this.emit('land', { id: c.id, power: c.landed, air: c.lastAir });
        if (c.id === PLAYER) {
          if (c.lastAir > 0.45 && racing) this.emit('air', { t: c.lastAir });
          if (c.lastAir > this.stats.air && racing) this.stats.air = c.lastAir;
        }
        c.landed = 0;
      }
    }

    // recoveries
    for (let i = 0; i < 6; i++) this.recover(cars[i], dt, i === PLAYER);

    if (!racing) return;
    // checkpoints and the storm clock
    if (this.phase === 'racing') {
      this.clock -= dt;
      const cps = track.checkpoints;
      if (this.cp < cps.length && P.s >= cps[this.cp]) {
        const add = this.clockFor(this.cp + 1, this.cpSeg(this.cp + 1));
        this.clock += add;
        const split = this.t;
        const bestSplit = this.best && this.best.splits ? this.best.splits[this.cp] : 0;
        this.splits.push(split);
        this.emit('cp', { n: this.cp + 1, add, split, delta: bestSplit ? split - bestSplit : null });
        this.cp++;
      }
      if (this.clock <= 0) {
        this.clock = 0;
        this.phase = 'over';
        this.result = 'timeout';
        this.emit('timeout', {});
      }
    }
    // finishing
    for (let i = 0; i < 6; i++) {
      const c = cars[i];
      if (!c.finished && c.s >= this.finishS) {
        c.finished = this.t;
        if (i === PLAYER) {
          let ahead = 0;
          for (let j = 0; j < 6; j++) if (j !== PLAYER && cars[j].finished && cars[j].finished <= this.t) ahead++;
          this.finishPos = ahead + 1;
          this.finishT = this.t;
          this.phase = 'finished';
          this.result = this.finishPos === 1 ? 'win' : 'lose';
          this.saveGhostIfBest();
          this.emit('finish', { pos: this.finishPos, time: this.t });
        } else this.emit('rivalFinish', { id: i });
      }
    }
    if (this.phase === 'finished') {
      this.overT += dt;
      if (this.overT > 3.2) this.phase = 'over';
    }
    // positions
    const ord = this.order;
    ord.sort(this.cmp);
    this.pos = ord.indexOf(PLAYER) + 1;
    if (this.pos !== this.prevPos && this.phase === 'racing') {
      if (this.pos < this.prevPos) { this.stats.passes++; this.emit('pass', { pos: this.pos }); }
      else this.emit('passed', { pos: this.pos });
      this.prevPos = this.pos;
    }
    // stats
    const kmh = P.speed * 3.6;
    if (kmh > this.stats.top) this.stats.top = kmh;
    if (Math.abs(P.slip) > 0.3 && P.speed > 12 && P.grounded >= 3) {
      this.stats.drift += P.speed * dt;
      this.driftRun += P.speed * dt;
    } else if (this.driftRun > 0) {
      if (this.driftRun > 40) this.emit('drift', { m: this.driftRun });
      this.driftRun = 0;
    }
    // ghost recording
    if (this.phase === 'racing' && this.ghostTick++ % GHOST_EVERY === 0 && this.ghostN < 20000) {
      const o = this.ghostN * 7, g = this.ghostBuf;
      g[o] = P.px; g[o + 1] = P.py; g[o + 2] = P.pz;
      g[o + 3] = P.qx; g[o + 4] = P.qy; g[o + 5] = P.qz; g[o + 6] = P.qw;
      this.ghostN++;
    }
  }

  onHit(car, v, kind) {
    if (car.id === PLAYER && v > 3) {
      this.stats.hits++;
      this.emit('hit', { v, kind });
    }
    car.lastHit = v;
  }

  recover(c, dt, isPlayer) {
    const roadY = track.Y[clamp(Math.round(c.s / STEP), 0, track.N - 1)];
    const far = Math.abs(c.d) > (isPlayer ? 22 : 14);
    const flipped = c.uy < 0.4;
    const fell = c.py < roadY - 14;
    const stuck = c.speed < 1.5 && (c.input.throttle > 0.5 || !isPlayer) && this.phase === 'racing' && (Math.abs(c.d) > 6 || !isPlayer);
    // hung up on something with the wheels off the ground, or going nowhere off the road
    if (c.grounded === 0) c.hangT = (c.hangT || 0) + dt; else c.hangT = 0;
    if (c.s > (c.bestS || 0) + 2) { c.bestS = c.s; c.noProgT = 0; } else c.noProgT = (c.noProgT || 0) + dt;
    const hung = c.hangT > 2.6 || (c.noProgT > 5 && Math.abs(c.d) > 5 && this.phase === 'racing');
    if (Math.abs(c.d) < 4 && c.grounded >= 3 && !flipped && c.s > c.safeS) c.safeS = c.s;
    if ((far || flipped || fell || stuck || hung) && !c.finished) c.resetT += dt; else c.resetT = Math.max(0, c.resetT - dt * 2);
    const limit = fell || hung ? 0.3 : stuck ? 3.0 : isPlayer ? 1.6 : 1.2;
    if (c.resetT > limit) this.resetCar(c, isPlayer);
  }

  resetCar(c, isPlayer) {
    const s = Math.max(10, Math.min(c.safeS, c.s) - 12);
    c.placeOnTrack(s, 0);
    // roll away at a sensible speed along the road
    const v = 9;
    c.vx = c.fx * v; c.vz = c.fz * v;
    c.resetT = 0;
    c.safeS = s;
    c.hangT = 0; c.noProgT = 0; c.bestS = s;
    if (isPlayer) { this.stats.resets++; this.emit('reset', {}); }
  }

  manualReset() {
    if (this.phase === 'racing') this.resetCar(this.player, true);
  }

  // ---- ghost ---------------------------------------------------------------------
  loadBest() {
    try {
      const raw = store.get('dts.best.v1');
      if (!raw) return null;
      const o = JSON.parse(raw);
      const bin = atob(o.g);
      const n = bin.length / 2;
      const q = new Int16Array(n);
      for (let i = 0; i < n; i++) q[i] = (bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) << 16 >> 16;
      // positions are stored as deltas in centimetres, rotations as 1/32000
      const frames = n / 7;
      const g = new Float32Array(frames * 7);
      let x = o.x0, y = o.y0, z = o.z0;
      for (let f = 0; f < frames; f++) {
        x += q[f * 7] / 100; y += q[f * 7 + 1] / 100; z += q[f * 7 + 2] / 100;
        g[f * 7] = x; g[f * 7 + 1] = y; g[f * 7 + 2] = z;
        for (let k = 3; k < 7; k++) g[f * 7 + k] = q[f * 7 + k] / 32000;
      }
      return { time: o.time, pos: o.pos, splits: o.splits, ghost: g, frames };
    } catch (e) { return null; }
  }

  saveGhostIfBest() {
    const time = this.t;
    if (this.practice) return false;
    if (this.best && this.best.time <= time) return false;
    const frames = this.ghostN;
    const g = this.ghostBuf.slice(0, frames * 7);
    this.best = { time, pos: this.finishPos, splits: this.splits.slice(), ghost: g, frames };
    try {
      const q = new Int16Array(frames * 7);
      let x = g[0], y = g[1], z = g[2];
      const x0 = x, y0 = y, z0 = z;
      let px = x0, py = y0, pz = z0;
      for (let f = 0; f < frames; f++) {
        const dx = Math.round((g[f * 7] - px) * 100), dy = Math.round((g[f * 7 + 1] - py) * 100), dz = Math.round((g[f * 7 + 2] - pz) * 100);
        q[f * 7] = clamp(dx, -32000, 32000); q[f * 7 + 1] = clamp(dy, -32000, 32000); q[f * 7 + 2] = clamp(dz, -32000, 32000);
        px += q[f * 7] / 100; py += q[f * 7 + 1] / 100; pz += q[f * 7 + 2] / 100;
        for (let k = 3; k < 7; k++) q[f * 7 + k] = Math.round(g[f * 7 + k] * 32000);
      }
      let bin = '';
      const u8 = new Uint8Array(q.buffer);
      for (let i = 0; i < u8.length; i += 4096) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 4096));
      store.set('dts.best.v1', JSON.stringify({ time, pos: this.finishPos, splits: this.splits, x0, y0, z0, g: btoa(bin) }));
      void x; void y; void z;
    } catch (e) { /* storage refused: keep the ghost for this session only */ }
    this.emit('newBest', { time });
    return true;
  }

  // Ghost pose at race time t, written into out {x,y,z,qx,qy,qz,qw}; false if none.
  ghostAt(t, out) {
    const b = this.best;
    if (!b || !b.ghost) return false;
    const f = (t * 60) / GHOST_EVERY;
    const i = Math.floor(f);
    if (i < 0 || i >= b.frames - 1) return false;
    const a = f - i, g = b.ghost, o = i * 7, p = o + 7;
    out.x = g[o] + (g[p] - g[o]) * a;
    out.y = g[o + 1] + (g[p + 1] - g[o + 1]) * a;
    out.z = g[o + 2] + (g[p + 2] - g[o + 2]) * a;
    // nlerp the rotation
    let qx = g[o + 3], qy = g[o + 4], qz = g[o + 5], qw = g[o + 6];
    let bx = g[p + 3], by = g[p + 4], bz = g[p + 5], bw = g[p + 6];
    if (qx * bx + qy * by + qz * bz + qw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    qx += (bx - qx) * a; qy += (by - qy) * a; qz += (bz - qz) * a; qw += (bw - qw) * a;
    const l = Math.hypot(qx, qy, qz, qw) || 1;
    out.qx = qx / l; out.qy = qy / l; out.qz = qz / l; out.qw = qw / l;
    return true;
  }
}
void speedProfile;
