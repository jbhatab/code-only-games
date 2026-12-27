// The battle simulation: soldiers, regiments, morale, arrows, stones and engines.
// Runs in fixed ticks and never draws. Everything hot lives in typed arrays.
import {
  UNIT, MELEE, ARROW_VS, STONE_VS, ENGINE, FIELD, FORWARD,
  T_INF, T_ARCH, T_CAV, T_CREW, MAX_SOLDIERS, MAX_ARROWS,
} from './config.js';
import { clamp, makeRng } from './util.js';
import { WALL_X0, WALL_X1, WALL_TOP } from './world.js';

// Soldier modes
export const M_FORM = 0, M_FIGHT = 1, M_ROUT = 2, M_DEAD = 3, M_GONE = 4;
// Regiment states
export const R_FORMED = 0, R_ROUT = 1, R_BROKEN = 2, R_GONE = 3;
// Regiment orders
export const O_HOLD = 0, O_MOVE = 1, O_ATTACK = 2;

const GX0 = -18, GZ0 = -13, GW = 36, GH = 26;
const EV_CAP = 1024;

export class Sim {
  constructor(world) {
    this.world = world;
    const N = MAX_SOLDIERS;
    this.n = 0;
    this.x = new Float32Array(N); this.z = new Float32Array(N);
    this.vx = new Float32Array(N); this.vz = new Float32Array(N);
    this.hp = new Float32Array(N); this.team = new Uint8Array(N); this.type = new Uint8Array(N);
    this.reg = new Int16Array(N); this.mode = new Uint8Array(N);
    this.cd = new Float32Array(N); this.atkT = new Float32Array(N); this.tgt = new Int32Array(N);
    this.sx = new Float32Array(N); this.sz = new Float32Array(N);
    this.jx = new Float32Array(N); this.jz = new Float32Array(N); // formation looseness
    this.face = new Float32Array(N * 2);
    this.walk = new Float32Array(N); this.walkAmt = new Float32Array(N);
    this.flash = new Float32Array(N); this.deadT = new Float32Array(N);
    this.fall = new Int8Array(N); this.size = new Float32Array(N);
    this.fireDelay = new Float32Array(N); this.imp = new Float32Array(N);
    this.calm = new Float32Array(N); this.perch = new Float32Array(N);
    this.cheer = new Float32Array(N); this.seed = new Float32Array(N);
    this.gridHead = new Int32Array(GW * GH);
    this.gridNext = new Int32Array(N);

    // arrows
    const A = MAX_ARROWS;
    this.arrows = {
      x0: new Float32Array(A), y0: new Float32Array(A), z0: new Float32Array(A),
      x1: new Float32Array(A), y1: new Float32Array(A), z1: new Float32Array(A),
      t0: new Float32Array(A), dur: new Float32Array(A), h: new Float32Array(A),
      team: new Uint8Array(A), state: new Uint8Array(A), // 0 free, 1 flying, 2 stuck
      dmg: new Float32Array(A), stuckT: new Float32Array(A), next: 0,
    };
    this.stones = []; // {x0,y0,z0,x1,y1,z1,t0,dur,team,active,struct}
    for (let i = 0; i < 12; i++) this.stones.push({ active: false, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, t0: 0, dur: 1, team: 0, eng: null });

    this.regs = [];
    this.engines = [];
    this.events = [];
    for (let i = 0; i < EV_CAP; i++) this.events.push({ k: '', x: 0, z: 0, a: 0, b: 0, t: 0 });
    this.evHead = 0;
    this.time = 0;
    this.tickN = 0;
    this.rng = makeRng(7);
    this.kills = [0, 0];
    this.startCount = [0, 0];
    this.tmp2 = [0, 0];
    this.route = [];
    this.paused = false;
    this.armyMoraleDrain = [0, 0];
  }

  reset(seed = 7) {
    this.n = 0;
    this.regs.length = 0;
    this.engines.length = 0;
    this.time = 0;
    this.tickN = 0;
    this.rng.reseed(seed);
    this.kills[0] = this.kills[1] = 0;
    this.arrows.state.fill(0);
    for (const s of this.stones) s.active = false;
  }

  // ---- events for the drawing side and the sound -------------------------------------------
  emit(k, x, z, a = 0, b = 0) {
    const e = this.events[this.evHead % EV_CAP];
    e.k = k; e.x = x; e.z = z; e.a = a; e.b = b; e.t = this.time;
    this.evHead++;
  }

  // ---- building armies ---------------------------------------------------------------------
  addRegiment(team, type, count, x, z, opts = {}) {
    const u = UNIT[type];
    const fwd = FORWARD[team];
    const R = {
      id: this.regs.length, team, type, size0: count, alive: 0,
      members: [], grid: null, files: 1, ranks: 1, sp: u.spacing,
      ax: x, az: z, fx: opts.fx ?? fwd, fz: opts.fz ?? 0,
      mx: x, mz: z, mfx: opts.fx ?? fwd, mfz: opts.fz ?? 0,
      path: [], pathI: 0, moving: false, run: false,
      order: O_HOLD, target: null, targetTimer: 0,
      morale: opts.morale ?? 100, maxMorale: opts.morale ?? 100, state: R_FORMED,
      lastHit: -99, lastShot: -99, fighting: 0, lag: 0, cx: x, cz: z,
      volleyT: 1 + this.rng() * 1.5, fireTarget: null, garrison: !!opts.garrison,
      perch: opts.perch ?? 0, name: opts.name || '', engine: null, rallyT: 0,
      calmT: 0, routT: 0, role: opts.role || '', label: opts.label || '',
      selected: false, kills: 0, chargeT: -99, losses: 0, homeX: team === 0 ? FIELD.minX - 1 : FIELD.maxX + 1,
      waitT: 0, slotDirty: false, ai: {}, targetStruct: null,
    };
    this.regs.push(R);
    for (let k = 0; k < count; k++) {
      const i = this.n++;
      if (i >= MAX_SOLDIERS) { this.n = MAX_SOLDIERS; break; }
      this.team[i] = team; this.type[i] = type; this.reg[i] = R.id;
      this.hp[i] = u.hp * (opts.hpMul || 1);
      this.mode[i] = M_FORM; this.cd[i] = this.rng() * u.atk; this.atkT[i] = -1; this.tgt[i] = -1;
      this.vx[i] = 0; this.vz[i] = 0; this.flash[i] = 0; this.deadT[i] = 0;
      this.walk[i] = this.rng() * 6.28; this.walkAmt[i] = 0;
      this.fall[i] = this.rng() < 0.7 ? 1 : -1;
      this.size[i] = 0.92 + this.rng() * 0.16;
      this.jx[i] = (this.rng() - 0.5) * 0.09; this.jz[i] = (this.rng() - 0.5) * 0.09;
      this.face[i * 2] = R.fx; this.face[i * 2 + 1] = R.fz;
      this.fireDelay[i] = -1; this.imp[i] = 0; this.calm[i] = 0;
      this.perch[i] = R.perch; this.cheer[i] = 0; this.seed[i] = this.rng();
      R.members.push(i);
      R.alive++;
    }
    this.startCount[team] += R.alive;
    this.layout(R, opts.files || 0);
    // Put everyone straight on their slots.
    this.computeSlots(R);
    for (const i of R.members) { this.x[i] = this.sx[i]; this.z[i] = this.sz[i]; }
    return R;
  }

  addEngine(team, crewCount, x, z, opts = {}) {
    const R = this.addRegiment(team, T_CREW, crewCount, x, z, opts);
    const E = {
      team, reg: R, x, z, fx: R.fx, fz: R.fz, reload: 2 + this.rng() * 2, throwT: -1,
      alive: true, target: null, deadT: 0, arm: 0, released: false, shots: 0, aimX: x + R.fx * 10, aimZ: z,
    };
    R.engine = E;
    this.engines.push(E);
    this.computeSlots(R);
    for (const i of R.members) { this.x[i] = this.sx[i]; this.z[i] = this.sz[i]; }
    return E;
  }

  // Lay alive members into a grid of files x ranks, front rank first.
  layout(R, files) {
    const u = UNIT[R.type];
    const alive = [];
    for (const i of R.members) if (this.mode[i] !== M_DEAD && this.mode[i] !== M_GONE) alive.push(i);
    const n = alive.length;
    if (!files) files = Math.max(1, Math.ceil(n / u.ranks));
    files = Math.max(1, Math.min(files, n || 1));
    const ranks = Math.max(1, Math.ceil(n / files));
    R.files = files; R.ranks = ranks;
    R.grid = new Int16Array(files * ranks).fill(-1);
    // Sort by lateral position then depth so nobody crosses.
    const rx = -R.fz, rz = R.fx;
    alive.sort((a, b) => (this.x[a] - R.ax) * rx + (this.z[a] - R.az) * rz - ((this.x[b] - R.ax) * rx + (this.z[b] - R.az) * rz));
    let k = 0;
    for (let c = 0; c < files && k < n; c++) {
      const colN = Math.min(ranks, n - k, Math.ceil((n - k) / (files - c)));
      const col = alive.slice(k, k + colN);
      col.sort((a, b) => ((this.x[b] - R.ax) * R.fx + (this.z[b] - R.az) * R.fz) - ((this.x[a] - R.ax) * R.fx + (this.z[a] - R.az) * R.fz));
      for (let r = 0; r < col.length; r++) R.grid[r * files + c] = col[r];
      k += colN;
    }
    R.slotDirty = false;
  }

  // Fill holes in the front ranks from behind, after casualties.
  compact(R) {
    const F = R.files, G = R.grid;
    for (let c = 0; c < F; c++) {
      let w = 0;
      for (let r = 0; r < R.ranks; r++) {
        const i = G[r * F + c];
        if (i >= 0 && this.mode[i] !== M_DEAD && this.mode[i] !== M_GONE) {
          G[w * F + c] = i; if (w !== r) G[r * F + c] = -1; w++;
        } else G[r * F + c] = -1;
      }
    }
    // Pull rear soldiers into empty front cells from the deepest column.
    for (let r = 0; r < R.ranks - 1; r++) {
      for (let c = 0; c < F; c++) {
        if (G[r * F + c] >= 0) continue;
        let bestC = -1, bestDepth = r;
        for (let cc = 0; cc < F; cc++) {
          let d = 0; while (d < R.ranks && G[d * F + cc] >= 0) d++;
          if (d - 1 > bestDepth) { bestDepth = d - 1; bestC = cc; }
        }
        if (bestC < 0) break;
        G[r * F + c] = G[bestDepth * F + bestC];
        G[bestDepth * F + bestC] = -1;
      }
    }
    R.slotDirty = false;
  }

  computeSlots(R) {
    const F = R.files, sp = R.sp;
    const rx = -R.fz, rz = R.fx;
    if (R.type === T_CREW) {
      // the crew stands round its engine
      let k = 0;
      const n = R.alive;
      for (let j = 0; j < R.grid.length; j++) {
        const i = R.grid[j];
        if (i < 0) continue;
        const a = Math.PI + (k - (n - 1) / 2) * 0.62;
        const ca = Math.cos(a), sa = Math.sin(a);
        const ox = R.fx * ca - R.fz * sa, oz = R.fz * ca + R.fx * sa;
        this.sx[i] = R.ax + ox * 1.0;
        this.sz[i] = R.az + oz * 1.0;
        k++;
      }
      return;
    }
    const half = this.depth(R) / 2;
    for (let r = 0; r < R.ranks; r++) {
      const stagger = (r & 1) ? sp * 0.25 : -sp * 0.1;
      for (let c = 0; c < F; c++) {
        const i = R.grid[r * F + c];
        if (i < 0) continue;
        const lat = (c - (F - 1) / 2) * sp + stagger + this.jx[i];
        const dep = r * sp * (R.type === T_CAV ? 1.25 : 1) - half + this.jz[i];
        this.sx[i] = R.ax + rx * lat - R.fx * dep;
        this.sz[i] = R.az + rz * lat - R.fz * dep;
        if (R.garrison) {
          if (this.world.sections) {
            // archers on the wall walk stay inside its band
            this.sx[i] = clamp(this.sx[i], WALL_X0 + 0.12, WALL_X1 - 0.12);
          } else {
            // a tower top is small
            const ox = this.sx[i] - R.ax, oz = this.sz[i] - R.az, ol = Math.hypot(ox, oz);
            if (ol > 0.5) { this.sx[i] = R.ax + ox / ol * 0.5; this.sz[i] = R.az + oz / ol * 0.5; }
          }
        }
      }
    }
  }

  width(R) { return Math.max(0, R.files - 1) * R.sp; }
  depth(R) { return Math.max(0, R.ranks - 1) * R.sp * (R.type === T_CAV ? 1.25 : 1); }

  // ---- orders ------------------------------------------------------------------------------
  usable(R) { return R.state === R_FORMED && !R.garrison && R.alive > 0; }

  setPath(R, x, z) {
    this.world.route(R.ax, R.az, x, z, R.team, this.route);
    R.path = this.route.slice();
    R.pathI = 0;
    R.moving = true;
  }

  orderMove(R, x, z, fx, fz, run = false) {
    if (!this.usable(R)) return;
    const o = this.tmp2;
    this.world.resolve(x, z, 0.3, R.team, o);
    R.mx = clamp(o[0], FIELD.minX + 0.3, FIELD.maxX - 0.3);
    R.mz = clamp(o[1], FIELD.minZ + 0.3, FIELD.maxZ - 0.3);
    const l = Math.hypot(fx, fz) || 1;
    R.mfx = fx / l; R.mfz = fz / l;
    R.order = O_MOVE; R.target = null; R.run = run; R.targetStruct = null;
    this.setPath(R, R.mx, R.mz);
    this.calmAll(R, 0.4);
  }

  // Form one regiment on a segment, facing (fx,fz).
  orderLine(R, x0, z0, x1, z1, fx, fz) {
    if (!this.usable(R)) return;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const u = UNIT[R.type];
    const n = R.alive;
    let files = Math.round(len / R.sp) + 1;
    const minFiles = Math.max(1, Math.ceil(n / 8));
    files = clamp(files, minFiles, n);
    if (R.type === T_CREW) files = n;
    // re-lay soldiers into the new shape, sorted against the new frame
    R.fx = R.fx; // keep current facing for the sort, it is turned while moving
    const l = Math.hypot(fx, fz) || 1;
    const nfx = fx / l, nfz = fz / l;
    const oldFx = R.fx, oldFz = R.fz;
    R.fx = nfx; R.fz = nfz;
    const ax = R.ax, az = R.az;
    // sort relative to the destination frame
    R.ax = (x0 + x1) / 2; R.az = (z0 + z1) / 2;
    this.layout(R, files);
    R.ax = ax; R.az = az; R.fx = oldFx; R.fz = oldFz;
    const half = this.depth(R) / 2;
    this.orderMove(R, (x0 + x1) / 2 - nfx * half, (z0 + z1) / 2 - nfz * half, nfx, nfz, false);
    if (u) R.run = Math.hypot(R.mx - R.ax, R.mz - R.az) > 9 && R.type !== T_CREW;
  }

  orderAttack(R, T, run) {
    if (!this.usable(R) || !T || T.alive <= 0) return;
    R.order = O_ATTACK; R.target = T; R.run = run; R.targetTimer = 0; R.moving = true; R.targetStruct = null;
    if (run) R.chargeT = this.time;
    this.retarget(R);
    this.calmAll(R, 0);
    if (run) this.emit('charge', R.cx, R.cz, R.type, R.team);
  }

  // Spears and knights can hack at a gate or wall section.
  orderAttackStruct(R, S) {
    if (!this.usable(R) || !S || !S.alive) return;
    const z = clamp((S.z0 + S.z1) / 2, FIELD.minZ + 0.5, FIELD.maxZ - 0.5);
    const half = this.depth(R) / 2;
    this.orderMove(R, WALL_X0 - 0.35 - half, z, 1, 0, false);
    R.targetStruct = S;
  }

  orderHold(R) {
    if (!this.usable(R)) return;
    R.order = O_HOLD; R.moving = false; R.target = null;
    R.mx = R.ax; R.mz = R.az; R.mfx = R.fx; R.mfz = R.fz;
  }

  calmAll(R, t) {
    for (const i of R.members) {
      this.calm[i] = t;
      if (t > 0) this.tgt[i] = -1;
    }
  }

  // Engines: aim at a point, a regiment or a wall section.
  orderBombard(R, target) {
    const E = R.engine;
    if (!E || !E.alive) return;
    E.target = target;
    // turn to face it
    const tx = target.reg ? target.reg.cx : target.x, tz = target.reg ? target.reg.cz : target.z;
    const dx = tx - R.ax, dz = tz - R.az, d = Math.hypot(dx, dz) || 1;
    if (d > ENGINE.range) {
      // walk into range first
      const go = d - ENGINE.range + 1.5;
      this.orderMove(R, R.ax + (dx / d) * go, R.az + (dz / d) * go, dx / d, dz / d);
    } else {
      R.mfx = dx / d; R.mfz = dz / d;
      if (!R.moving) { R.order = O_HOLD; R.mx = R.ax; R.mz = R.az; }
    }
  }

  // Move an attacking regiment toward its target.
  retarget(R) {
    const T = R.target;
    if (!T || T.state === R_GONE || T.alive <= 0) { R.target = null; R.order = O_HOLD; R.moving = false; R.mx = R.ax; R.mz = R.az; return; }
    const dx = T.cx - R.ax, dz = T.cz - R.az;
    const d = Math.hypot(dx, dz) || 1;
    const fx = dx / d, fz = dz / d;
    if (R.type === T_ARCH) {
      // bows close to shooting range and stand
      const range = UNIT[T_ARCH].range;
      R.mfx = fx; R.mfz = fz;
      if (d < range * 0.85) { R.moving = false; R.mx = R.ax; R.mz = R.az; return; }
      const go = d - range * 0.78;
      this.world.route(R.ax, R.az, R.ax + fx * go, R.az + fz * go, R.team, this.route);
      R.path = this.route.slice(); R.pathI = 0; R.moving = true;
      R.mx = R.ax + fx * go; R.mz = R.az + fz * go;
      return;
    }
    // aim our middle so the two front ranks meet
    const off = this.depth(R) / 2 + this.depth(T) / 2 + 0.2;
    const tx = T.cx - fx * off, tz = T.cz - fz * off;
    R.mfx = fx; R.mfz = fz;
    this.world.route(R.ax, R.az, tx, tz, R.team, this.route);
    R.path = this.route.slice(); R.pathI = 0;
    R.mx = tx; R.mz = tz; R.moving = true;
  }

  // ---- the tick ----------------------------------------------------------------------------
  tick(dt) {
    this.time += dt;
    this.tickN++;
    this.buildGrid();
    for (let r = 0; r < this.regs.length; r++) this.updateRegiment(this.regs[r], dt);
    this.updateSoldiers(dt);
    this.separate();
    this.updateArrows(dt);
    this.updateEngines(dt);
    this.updateStones();
    this.updateArmyMorale(dt);
  }

  buildGrid() {
    const head = this.gridHead, next = this.gridNext;
    head.fill(-1);
    for (let i = 0; i < this.n; i++) {
      const m = this.mode[i];
      if (m === M_DEAD || m === M_GONE) continue;
      const c = this.cellOf(this.x[i], this.z[i]);
      next[i] = head[c];
      head[c] = i;
    }
  }

  cellOf(x, z) {
    let cx = Math.floor(x - GX0), cz = Math.floor(z - GZ0);
    if (cx < 0) cx = 0; else if (cx >= GW) cx = GW - 1;
    if (cz < 0) cz = 0; else if (cz >= GH) cz = GH - 1;
    return cx + cz * GW;
  }

  // Nearest living enemy of `team` within r of (x,z), or -1.
  nearestEnemy(x, z, r, team) {
    const head = this.gridHead, next = this.gridNext;
    let c0 = Math.floor(x - r - GX0), c1 = Math.floor(x + r - GX0);
    let r0 = Math.floor(z - r - GZ0), r1 = Math.floor(z + r - GZ0);
    if (c0 < 0) c0 = 0; if (c1 >= GW) c1 = GW - 1; if (r0 < 0) r0 = 0; if (r1 >= GH) r1 = GH - 1;
    let best = -1, bd = r * r;
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        for (let j = head[cx + cz * GW]; j >= 0; j = next[j]) {
          if (this.team[j] === team) continue;
          if (this.perch[j] > 0.5) continue; // nobody can reach soldiers on the walls
          const dx = this.x[j] - x, dz = this.z[j] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bd) { bd = d2; best = j; }
        }
      }
    }
    return best;
  }

  // nearest living soldier of one regiment
  nearestOfReg(x, z, r, T) {
    const head = this.gridHead, next = this.gridNext;
    let c0 = Math.floor(x - r - GX0), c1 = Math.floor(x + r - GX0);
    let r0 = Math.floor(z - r - GZ0), r1 = Math.floor(z + r - GZ0);
    if (c0 < 0) c0 = 0; if (c1 >= GW) c1 = GW - 1; if (r0 < 0) r0 = 0; if (r1 >= GH) r1 = GH - 1;
    let best = -1, bd = r * r;
    const id = T.id;
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        for (let j = head[cx + cz * GW]; j >= 0; j = next[j]) {
          if (this.reg[j] !== id || this.perch[j] > 0.5) continue;
          const dx = this.x[j] - x, dz = this.z[j] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bd) { bd = d2; best = j; }
        }
      }
    }
    return best;
  }

  countEnemiesNear(x, z, r, team) {
    const head = this.gridHead, next = this.gridNext;
    let c0 = Math.floor(x - r - GX0), c1 = Math.floor(x + r - GX0);
    let r0 = Math.floor(z - r - GZ0), r1 = Math.floor(z + r - GZ0);
    if (c0 < 0) c0 = 0; if (c1 >= GW) c1 = GW - 1; if (r0 < 0) r0 = 0; if (r1 >= GH) r1 = GH - 1;
    let n = 0;
    const rr = r * r;
    for (let cz = r0; cz <= r1; cz++) {
      for (let cx = c0; cx <= c1; cx++) {
        for (let j = head[cx + cz * GW]; j >= 0; j = next[j]) {
          if (this.team[j] === team || this.mode[j] === M_ROUT) continue;
          const dx = this.x[j] - x, dz = this.z[j] - z;
          if (dx * dx + dz * dz < rr) n++;
        }
      }
    }
    return n;
  }

  updateRegiment(R, dt) {
    if (R.state === R_GONE) return;
    if (R.alive <= 0) { R.state = R_GONE; if (R.engine) this.killEngine(R.engine); return; }
    const u = UNIT[R.type];
    // centroid and lag (every few ticks)
    if ((this.tickN + R.id) % 6 === 0) {
      let sx = 0, sz = 0, n = 0, f = 0;
      for (const i of R.members) {
        const m = this.mode[i];
        if (m === M_DEAD || m === M_GONE) continue;
        sx += this.x[i]; sz += this.z[i]; n++;
        if (m === M_FIGHT) f++;
      }
      if (n) { R.cx = sx / n; R.cz = sz / n; }
      R.fighting = f;
      if (R.slotDirty && R.state === R_FORMED) this.compact(R);
    }

    const recent = this.time - R.lastHit < 2.2 || this.time - R.lastShot < 2.5;
    if (R.state === R_FORMED) {
      if (!recent) R.morale = Math.min(R.maxMorale, R.morale + 3.2 * dt);
      if (R.morale < 10) this.rout(R);
    } else if (R.state === R_ROUT) {
      R.routT += dt;
      const near = (this.tickN + R.id) % 15 === 0 ? this.countEnemiesNear(R.cx, R.cz, 4.5, R.team) : -1;
      if (near === 0) R.calmT += dt * 15; else if (near > 0) R.calmT = 0;
      R.morale = Math.min(60, R.morale + (R.calmT > 1 ? 6 : 0.5) * dt);
      if (R.alive / R.size0 < 0.22) R.state = R_BROKEN;
      else if (R.morale > 42 && R.calmT > 3 && R.routT > 4) this.rally(R);
    }

    if (R.state !== R_FORMED) return;

    // attack orders follow the target
    if (R.order === O_ATTACK) {
      R.targetTimer -= dt;
      if (!R.target || R.target.state === R_GONE || R.target.alive <= 0 ||
          (R.target.state !== R_FORMED && R.type !== T_CAV)) {
        R.order = O_HOLD; R.target = null; R.moving = false; R.mx = R.ax; R.mz = R.az; R.mfx = R.fx; R.mfz = R.fz;
      } else if (R.targetTimer <= 0) {
        R.targetTimer = 0.5;
        if (R.fighting < R.alive * 0.3) this.retarget(R);
        else { R.moving = false; }
      }
    }

    // move the anchor
    if (R.moving && R.path.length) {
      const wx = R.path[R.pathI], wz = R.path[R.pathI + 1];
      const dx = wx - R.ax, dz = wz - R.az;
      const d = Math.hypot(dx, dz);
      const last = R.pathI + 2 >= R.path.length;
      let spd = (R.run ? u.run * 0.92 : u.march) * this.world.speedAt(R.ax, R.az);
      spd *= clamp(1.3 - R.lag * 0.45, 0.25, 1);
      if (R.type === T_CREW) spd = ENGINE.speed * clamp(1.3 - R.lag * 0.45, 0.3, 1);
      if (d < 0.05 || (d < spd * dt)) {
        R.ax = wx; R.az = wz;
        if (last) {
          R.moving = false;
          if (R.order === O_MOVE) R.order = O_HOLD;
        } else R.pathI += 2;
      } else {
        R.ax += (dx / d) * spd * dt; R.az += (dz / d) * spd * dt;
      }
      // face along the march when far, else the final facing
      let remain = d;
      for (let k = R.pathI + 2; k + 1 < R.path.length; k += 2) remain += Math.hypot(R.path[k] - R.path[k - 2], R.path[k + 1] - R.path[k - 1]);
      let tfx = R.mfx, tfz = R.mfz;
      const back = d > 0.01 ? ((dx / d) * R.mfx + (dz / d) * R.mfz) : 1;
      if (remain > 3.5 && d > 0.01 && back < 0.2) { tfx = dx / d; tfz = dz / d; }
      this.turn(R, tfx, tfz, dt * (R.type === T_CAV ? 2.2 : 1.6));
    } else {
      this.turn(R, R.mfx, R.mfz, dt * 1.6);
    }
    this.computeSlots(R);
  }

  turn(R, tx, tz, maxA) {
    const cross = R.fx * tz - R.fz * tx;
    const dot = R.fx * tx + R.fz * tz;
    let a = Math.atan2(cross, dot);
    if (Math.abs(a) < 1e-4) return;
    a = clamp(a, -maxA, maxA);
    const c = Math.cos(a), s = Math.sin(a);
    const nx = R.fx * c - R.fz * s, nz = R.fz * c + R.fx * s;
    R.fx = nx; R.fz = nz;
  }

  rout(R) {
    if (R.state !== R_FORMED || R.garrison) {
      if (R.garrison && R.state === R_FORMED && R.morale < 10) R.morale = 10;
      return;
    }
    R.state = R_ROUT; R.routT = 0; R.calmT = 0; R.order = O_HOLD; R.target = null; R.moving = false;
    this.emit('rout', R.cx, R.cz, R.team, R.id);
    for (const i of R.members) {
      if (this.mode[i] === M_FORM || this.mode[i] === M_FIGHT) { this.mode[i] = M_ROUT; this.tgt[i] = -1; }
    }
    // panic spreads, the other side takes heart
    for (const Q of this.regs) {
      if (Q === R || Q.state !== R_FORMED) continue;
      const d = Math.hypot(Q.cx - R.cx, Q.cz - R.cz);
      if (d > 8) continue;
      if (Q.team === R.team) Q.morale -= 6 * (1 - d / 10);
      else Q.morale = Math.min(Q.maxMorale, Q.morale + 8);
    }
  }

  rally(R) {
    R.state = R_FORMED; R.morale = Math.max(R.morale, 45);
    R.ax = R.cx; R.az = R.cz;
    const fwd = FORWARD[R.team];
    R.fx = fwd; R.fz = 0; R.mfx = fwd; R.mfz = 0; R.mx = R.ax; R.mz = R.az;
    R.order = O_HOLD; R.moving = false;
    for (const i of R.members) if (this.mode[i] === M_ROUT) this.mode[i] = M_FORM;
    this.layout(R, 0);
    this.emit('rally', R.cx, R.cz, R.team, R.id);
  }

  updateSoldiers(dt) {
    const W = this.world;
    const regs = this.regs;
    const tickN = this.tickN;
    const o = this.tmp2;
    for (let R of regs) R._lagSum = 0, R._lagN = 0;
    for (let i = 0; i < this.n; i++) {
      const mode = this.mode[i];
      if (mode === M_DEAD || mode === M_GONE) {
        this.deadT[i] += dt;
        continue;
      }
      const R = regs[this.reg[i]];
      const ty = this.type[i];
      const u = UNIT[ty];
      const team = this.team[i];
      let px = this.x[i], pz = this.z[i];
      let dx = 0, dz = 0, spd = u.march, fight = false;
      if (this.flash[i] > 0) this.flash[i] -= dt;
      if (this.cheer[i] > 0) this.cheer[i] -= dt;
      if (this.calm[i] > 0) this.calm[i] -= dt;
      this.cd[i] -= dt;
      if (this.imp[i] > 0) this.imp[i] -= dt;

      if (mode === M_ROUT) {
        // run for your own edge of the page
        const ex = R.homeX;
        dx = ex - px; dz = (this.seed[i] - 0.5) * 6;
        if (W.sections && team === 1 && px < WALL_X0) {
          // defenders flee back through an opening if there is one
          const op = W.openings(1);
          if (op.length) { let best = op[0]; for (const zz of op) if (Math.abs(zz - pz) < Math.abs(best - pz)) best = zz; dz = (best - pz) * 3; }
        }
        spd = u.run * 0.88;
        if ((team === 0 && px < FIELD.minX - 0.6) || (team === 1 && px > FIELD.maxX + 0.6)) {
          this.mode[i] = M_GONE; this.deadT[i] = 0; R.alive--; R.slotDirty = true;
          continue;
        }
      } else {
        // look for someone to fight
        let t = this.tgt[i];
        if (t >= 0 && (this.mode[t] === M_DEAD || this.mode[t] === M_GONE)) t = -1;
        if (((tickN + i) % 6 === 0 || t < 0) && this.calm[i] <= 0 && !R.garrison) {
          let er = u.engage;
          if (R.fighting > 2) er += 0.8;
          if (ty === T_ARCH && R.order !== O_ATTACK) er = 1.0;
          // riders on the move only fight what they bump into
          if (ty === T_CAV && R.moving && R.run) er = 0.75;
          let nt = this.nearestEnemy(px, pz, er, team);
          // with a chosen target, its men are hunted from further off
          if (R.order === O_ATTACK && R.target) {
            const tt = this.nearestOfReg(px, pz, er + 1.6, R.target);
            if (tt >= 0) nt = tt;
          }
          if (nt >= 0) t = nt;
          else if (t >= 0) {
            const ddx = this.x[t] - px, ddz = this.z[t] - pz;
            if (ddx * ddx + ddz * ddz > er * er * 2.2) t = -1;
          }
        }
        this.tgt[i] = t;
        if (t >= 0) {
          const ex = this.x[t] - px, ez = this.z[t] - pz;
          const d = Math.hypot(ex, ez) || 1e-3;
          // do not chase too far from the line when holding
          const lsx = this.sx[i] - px, lsz = this.sz[i] - pz;
          if (R.order !== O_ATTACK && lsx * lsx + lsz * lsz > 20) {
            this.tgt[i] = -1; this.calm[i] = 1.2; t = -1;
          } else {
            fight = true;
            const want = u.reach * 0.8 + UNIT[this.type[t]].radius;
            dx = ex - (ex / d) * want; dz = ez - (ez / d) * want;
            spd = d > 1.0 ? u.run : u.march;
            this.face[i * 2] = ex / d; this.face[i * 2 + 1] = ez / d;
            // strike
            if (d < want + u.reach * 0.6 && this.atkT[i] < 0 && this.cd[i] <= 0) {
              this.atkT[i] = 0;
              this.cd[i] = u.atk * (0.85 + this.rng() * 0.3);
            }
          }
        }
        if (!fight) {
          dx = this.sx[i] - px; dz = this.sz[i] - pz;
          const d2 = dx * dx + dz * dz;
          spd = R.run ? u.run : u.march;
          if (d2 > 2.5) spd = Math.max(spd, u.march * 1.45);
          if (R.order === O_ATTACK && ty === T_CAV) spd = u.run;
          R._lagSum += Math.sqrt(d2); R._lagN++;
        }
        this.mode[i] = fight ? M_FIGHT : M_FORM;
        const S = R.targetStruct;
        if (!fight && S) {
          if (!S.alive) R.targetStruct = null;
          else if (px > WALL_X0 - 1.0 && px < WALL_X0 && pz > S.z0 - 0.2 && pz < S.z1 + 0.2) {
            this.face[i * 2] = 1; this.face[i * 2 + 1] = 0;
            if (this.atkT[i] < 0 && this.cd[i] <= 0) { this.atkT[i] = 0; this.cd[i] = u.atk * (0.85 + this.rng() * 0.3); }
            if (this.atkT[i] >= 0 && this.atkT[i] < 0.3 && this.atkT[i] + dt >= 0.3) {
              S.hp -= 0.011 * (ty === T_CAV ? 0.6 : 1);
              if (this.rng() < 0.25) this.emit('wallChip', WALL_X0 - 0.05, pz, 0, 0);
              if (S.hp <= 0 && S.alive) { S.alive = false; S.downT = this.time; this.emit('wallBreak', (S.x0 + S.x1) / 2, (S.z0 + S.z1) / 2, S.kind === 'gate' ? 1 : 0, 0); }
            }
          }
        }
      }

      // attack animation and the blow
      if (this.atkT[i] >= 0) {
        const prev = this.atkT[i];
        this.atkT[i] += dt;
        if (prev < 0.3 && this.atkT[i] >= 0.3) {
          const t = this.tgt[i];
          if (t >= 0 && this.mode[t] !== M_DEAD && this.mode[t] !== M_GONE) {
            const ex = this.x[t] - px, ez = this.z[t] - pz;
            const reach = u.reach + UNIT[this.type[t]].radius + 0.12;
            if (ex * ex + ez * ez < reach * reach) {
              let dmg = u.dmg * MELEE[ty][this.type[t]] * (0.8 + this.rng() * 0.4);
              // fighting from the water is hard; being caught in it is worse
              if (W.river) {
                if (W.inRiver(px, pz)) dmg *= 0.6;
                if (W.inRiver(this.x[t], this.z[t])) dmg *= 1.25;
              }
              this.hurt(t, dmg, px, pz, 0);
              if (this.rng() < 0.35) this.emit('clash', (px + this.x[t]) / 2, (pz + this.z[t]) / 2, ty, team);
            }
          }
        }
        if (this.atkT[i] > 0.55) this.atkT[i] = -1;
      }

      // archers loose when the regiment calls a volley
      if (ty === T_ARCH && this.fireDelay[i] >= 0) {
        this.fireDelay[i] -= dt;
        if (this.fireDelay[i] < 0) this.loose(i, R);
      }

      // steering with a little inertia; knights carry momentum
      const d = Math.hypot(dx, dz);
      let tvx = 0, tvz = 0;
      if (d > 0.02) {
        const s = Math.min(spd, d * 3.2);
        tvx = (dx / d) * s; tvz = (dz / d) * s;
      }
      const acc = ty === T_CAV ? 3.2 : 9;
      const k = Math.min(1, acc * dt);
      this.vx[i] += (tvx - this.vx[i]) * k;
      this.vz[i] += (tvz - this.vz[i]) * k;
      const sf = W.speedAt(px, pz);
      px += this.vx[i] * dt * sf;
      pz += this.vz[i] * dt * sf;
      if (R.garrison) {
        if (W.sections) px = clamp(px, WALL_X0 + 0.1, WALL_X1 - 0.1);
        else {
          const ox = px - R.ax, oz = pz - R.az, ol = Math.hypot(ox, oz);
          if (ol > 0.55) { px = R.ax + ox / ol * 0.55; pz = R.az + oz / ol * 0.55; }
        }
      } else {
        W.resolve(px, pz, u.radius, team, o);
        px = o[0]; pz = o[1];
      }
      this.x[i] = px; this.z[i] = pz;

      // walking and facing
      const sp2 = this.vx[i] * this.vx[i] + this.vz[i] * this.vz[i];
      const sp = Math.sqrt(sp2);
      this.walk[i] += sp * dt * (ty === T_CAV ? 4.2 : 8.5);
      const wa = Math.min(1, sp / (ty === T_CAV ? 1.0 : 0.55));
      this.walkAmt[i] += (wa - this.walkAmt[i]) * Math.min(1, dt * 8);
      if (!fight) {
        if (sp > 0.25) { this.face[i * 2] = this.vx[i] / sp; this.face[i * 2 + 1] = this.vz[i] / sp; }
        else if (mode !== M_ROUT) { this.face[i * 2] = R.fx; this.face[i * 2 + 1] = R.fz; }
      }
      // garrison soldiers fall with their wall
      if (R.garrison && W.sections) {
        const s = W.sectionAt(pz);
        if (s && !s.alive) this.kill(i, px, pz);
      }
    }
    for (let R of regs) R.lag = R._lagN ? R._lagSum / R._lagN : 0;

    // regiments of archers call volleys
    for (const R of regs) {
      if (R.type !== T_ARCH || R.state !== R_FORMED) continue;
      R.volleyT -= dt;
      if (R.volleyT > 0) continue;
      const T = this.pickFireTarget(R);
      R.fireTarget = T;
      if (!T) { R.volleyT = 0.5; continue; }
      R.volleyT = UNIT[T_ARCH].reload * (0.92 + this.rng() * 0.16);
      let any = 0;
      for (const i of R.members) {
        if (this.mode[i] !== M_FORM) continue;
        const v2 = this.vx[i] * this.vx[i] + this.vz[i] * this.vz[i];
        if (v2 > 0.3 && !R.garrison) continue;
        this.fireDelay[i] = this.rng() * 0.55;
        any++;
      }
      if (any) this.emit('volley', R.cx, R.cz, any, R.team);
    }
  }

  pickFireTarget(R) {
    const range = UNIT[T_ARCH].range + (R.perch > 0.5 ? 3 : 0);
    let best = null, bs = 1e9;
    for (const T of this.regs) {
      if (T.team === R.team || T.state === R_GONE || T.alive <= 0) continue;
      const d = Math.hypot(T.cx - R.cx, T.cz - R.cz);
      if (d > range) continue;
      let s = d;
      if (R.order === O_ATTACK && R.target === T) s -= 100;
      if (R.target === T) s -= 50;
      if (T.state !== R_FORMED) s += 6;
      if (T.perch > 0.5) s += 3;
      if (s < bs) { bs = s; best = T; }
    }
    return best;
  }

  loose(i, R) {
    const T = R.fireTarget;
    if (!T || T.alive <= 0) return;
    if (this.mode[i] !== M_FORM) return;
    // aim at a random soldier of the target regiment
    let t = -1;
    for (let k = 0; k < 6; k++) {
      const c = T.members[(this.rng() * T.members.length) | 0];
      if (this.mode[c] !== M_DEAD && this.mode[c] !== M_GONE) { t = c; break; }
    }
    if (t < 0) return;
    const px = this.x[i], pz = this.z[i];
    const dist = Math.hypot(this.x[t] - px, this.z[t] - pz);
    const range = UNIT[T_ARCH].range + (R.perch > 0.5 ? 3 : 0);
    if (dist > range * 1.08) return;
    const A = this.arrows;
    let a = -1;
    for (let k = 0; k < MAX_ARROWS; k++) {
      const j = (A.next + k) % MAX_ARROWS;
      if (A.state[j] === 0) { a = j; break; }
    }
    if (a < 0) {
      // recycle the oldest stuck arrow
      for (let k = 0; k < MAX_ARROWS; k++) { const j = (A.next + k) % MAX_ARROWS; if (A.state[j] === 2) { a = j; break; } }
      if (a < 0) return;
    }
    A.next = (a + 1) % MAX_ARROWS;
    const dur = 0.85 + dist * 0.075;
    const spread = 0.22 + dist * 0.035;
    const ang = this.rng() * 6.283, rr = Math.sqrt(this.rng()) * spread;
    const W = this.world;
    A.x0[a] = px; A.z0[a] = pz; A.y0[a] = W.height(px, pz) + 0.42 + this.perch[i];
    const tx = this.x[t] + this.vx[t] * dur * 0.8 + Math.cos(ang) * rr;
    const tz = this.z[t] + this.vz[t] * dur * 0.8 + Math.sin(ang) * rr;
    A.x1[a] = tx; A.z1[a] = tz; A.y1[a] = W.height(tx, tz) + this.perch[t];
    A.t0[a] = this.time; A.dur[a] = dur; A.h[a] = 0.9 + dist * 0.17;
    A.team[a] = this.team[i]; A.state[a] = 1;
    A.dmg[a] = UNIT[T_ARCH].arrowDmg * (0.85 + this.rng() * 0.3);
    this.atkT[i] = 0.12; // a short draw and release pose
  }

  updateArrows(dt) {
    const A = this.arrows;
    const now = this.time;
    for (let a = 0; a < MAX_ARROWS; a++) {
      const st = A.state[a];
      if (st === 0) continue;
      if (st === 2) {
        A.stuckT[a] += dt;
        if (A.stuckT[a] > 5) A.state[a] = 0;
        continue;
      }
      if (now - A.t0[a] < A.dur[a]) continue;
      // landed
      A.state[a] = 2; A.stuckT[a] = 0;
      const x = A.x1[a], z = A.z1[a];
      const team = A.team[a];
      const t = this.nearestEnemy(x, z, 0.34, team);
      let hitP = 0.8;
      if (t >= 0) {
        const Wd = this.world;
        if (Wd.forests.length && Wd.inForest(this.x[t], this.z[t])) hitP *= 0.5;
        if (this.perch[t] > 0.5) hitP *= 0.55;
        // shooting over a standing wall at the men sheltering right behind it
        if (Wd.sections && A.x0[a] < WALL_X0 && x > WALL_X1 && x < WALL_X1 + 2.8) {
          const sec = Wd.sectionAt(z);
          if (sec && sec.alive) hitP *= 0.3;
        }
        if (this.rng() < hitP) {
          const R = this.regs[this.reg[t]];
          let dmg = A.dmg[a] * ARROW_VS[this.type[t]];
          const adx = A.x1[a] - A.x0[a], adz = A.z1[a] - A.z0[a];
          if (R.state === R_FORMED && this.type[t] === T_INF && adx * R.fx + adz * R.fz < 0) dmg *= 0.55;
          R.lastShot = now;
          R.morale -= 0.22;
          this.hurt(t, dmg, A.x0[a], A.z0[a], 1);
          A.state[a] = 0; // the arrow is spent in the target
          this.emit('arrowHit', this.x[t], this.z[t], team, 0);
        }
      }
    }
  }

  // Damage soldier i, coming from (sx, sz). kind: 0 melee, 1 arrow, 2 stone, 3 impact
  hurt(i, dmg, sx, sz, kind) {
    if (this.mode[i] === M_DEAD || this.mode[i] === M_GONE) return;
    const R = this.regs[this.reg[i]];
    let mul = 1;
    if (R.state !== R_FORMED) mul = 1.8;
    else if (kind === 0 || kind === 3) {
      const rx = sx - this.x[i], rz = sz - this.z[i];
      const d = Math.hypot(rx, rz) || 1;
      const dot = (rx * R.fx + rz * R.fz) / d;
      if (dot < -0.35) { mul = 1.9; R.morale -= 0.7; }
      else if (dot < 0.35) { mul = 1.4; R.morale -= 0.3; }
    }
    this.hp[i] -= dmg * mul;
    this.flash[i] = 0.22;
    R.lastHit = this.time;
    if (kind !== 1) {
      const rx = this.x[i] - sx, rz = this.z[i] - sz;
      const d = Math.hypot(rx, rz) || 1;
      const kb = kind === 3 ? 2.6 : kind === 2 ? 3.5 : 0.55;
      this.vx[i] += (rx / d) * kb; this.vz[i] += (rz / d) * kb;
    }
    if (this.hp[i] <= 0) this.kill(i, sx, sz);
  }

  kill(i, sx, sz) {
    if (this.mode[i] === M_DEAD || this.mode[i] === M_GONE) return;
    const R = this.regs[this.reg[i]];
    this.mode[i] = M_DEAD;
    this.deadT[i] = 0;
    this.hp[i] = 0;
    this.atkT[i] = -1;
    R.alive--; R.losses++;
    R.slotDirty = true;
    R.morale -= (100 / R.size0) * 0.85;
    const other = 1 - this.team[i];
    this.kills[other]++;
    this.emit('death', this.x[i], this.z[i], this.team[i], this.type[i]);
  }

  // Bodies push apart; knights crash into the enemy.
  separate() {
    const head = this.gridHead, next = this.gridNext;
    const X = this.x, Z = this.z;
    for (let i = 0; i < this.n; i++) {
      const mi = this.mode[i];
      if (mi === M_DEAD || mi === M_GONE) continue;
      if (this.perch[i] > 0.5) continue;
      const ti = this.type[i];
      const ri = UNIT[ti].radius;
      const xi = X[i], zi = Z[i];
      const cx = Math.floor(xi - GX0), cz = Math.floor(zi - GZ0);
      const isCav = ti === T_CAV;
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        if (gz < 0 || gz >= GH) continue;
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          if (gx < 0 || gx >= GW) continue;
          for (let j = head[gx + gz * GW]; j >= 0; j = next[j]) {
            if (j <= i) continue;
            if (this.perch[j] > 0.5) continue;
            const tj = this.type[j];
            const rr = ri + UNIT[tj].radius;
            let dx = X[j] - X[i], dz = Z[j] - Z[i];
            const d2 = dx * dx + dz * dz;
            if (d2 >= rr * rr) continue;
            const d = Math.sqrt(d2) || 1e-3;
            if (d2 < 1e-8) { dx = 0.01 * ((i & 1) ? 1 : -1); dz = 0.01; }
            const enemy = this.team[i] !== this.team[j];
            if (enemy && (isCav || tj === T_CAV)) this.impact(isCav ? i : j, isCav ? j : i);
            const over = (rr - d) * (enemy ? 0.5 : 0.35);
            const mi2 = UNIT[ti].mass, mj2 = UNIT[tj].mass;
            const wi = mj2 / (mi2 + mj2), wj = 1 - wi;
            const nx = dx / d, nz = dz / d;
            X[i] -= nx * over * wi; Z[i] -= nz * over * wi;
            X[j] += nx * over * wj; Z[j] += nz * over * wj;
          }
        }
      }
    }
  }

  impact(c, v) {
    if (this.imp[c] > 0) return;
    const sp = Math.hypot(this.vx[c], this.vz[c]);
    if (sp < 2.3) return;
    if (this.mode[v] === M_DEAD || this.mode[v] === M_GONE) return;
    this.imp[c] = 0.9;
    const RV = this.regs[this.reg[v]];
    const tv = this.type[v];
    const rx = this.x[c] - this.x[v], rz = this.z[c] - this.z[v];
    const d = Math.hypot(rx, rz) || 1;
    const front = (rx * RV.fx + rz * RV.fz) / d;
    const braced = tv === T_INF && RV.state === R_FORMED && front > 0.25;
    const k = sp / UNIT[T_CAV].run;
    if (braced) {
      // the spears hold: the horse takes the worst of it
      this.hurt(v, UNIT[T_CAV].impact * 0.35 * k, this.x[c], this.z[c], 3);
      this.hurt(c, 3.6 * k, this.x[v], this.z[v], 0);
      this.vx[c] *= 0.25; this.vz[c] *= 0.25;
      this.emit('brace', this.x[v], this.z[v], 0, this.team[v]);
    } else {
      const mul = tv === T_CAV ? 0.6 : tv === T_INF ? 1.0 : 1.4;
      RV.morale -= 1.3;
      this.hurt(v, UNIT[T_CAV].impact * k * mul, this.x[c], this.z[c], 3);
      this.vx[c] *= 0.6; this.vz[c] *= 0.6;
      this.emit('impact', this.x[v], this.z[v], 0, this.team[c]);
    }
  }

  // ---- engines and stones ------------------------------------------------------------------
  killEngine(E) {
    if (!E.alive) return;
    E.alive = false; E.deadT = 0;
    this.emit('engineDown', E.x, E.z, E.team, 0);
  }

  autoEngineTarget(E) {
    const W = this.world;
    // defenders and attackers both prefer stone in the castle battle
    if (W.sections && E.team === 0) {
      let best = null, bd = 1e9;
      for (const s of W.sections) {
        if (!s.alive || s.kind === 'end') continue;
        const sx = (s.x0 + s.x1) / 2, sz = (s.z0 + s.z1) / 2;
        const d = Math.hypot(sx - E.x, sz - E.z);
        if (d > ENGINE.range) continue;
        let score = d + (s.kind === 'gate' ? -12 : s.kind === 'tower' ? -4 : 0);
        if (score < bd) { bd = score; best = s; }
      }
      if (best) return { struct: best, x: (best.x0 + best.x1) / 2, z: (best.z0 + best.z1) / 2 };
    }
    let best = null, bs = -1e9;
    for (const T of this.regs) {
      if (T.team === E.team || T.state === R_GONE || T.alive <= 0) continue;
      const d = Math.hypot(T.cx - E.x, T.cz - E.z);
      if (d > ENGINE.range || d < ENGINE.minRange) continue;
      // dense blocks of foot are the best target
      let s = T.alive * (T.type === T_INF ? 1.4 : T.type === T_ARCH ? 1.1 : 0.5) - d * 0.8;
      if (T.state !== R_FORMED) s -= 30;
      if (T.fighting > T.alive * 0.3) s -= 20; // do not crush your own men in the melee
      if (s > bs) { bs = s; best = T; }
    }
    return best ? { reg: best } : null;
  }

  updateEngines(dt) {
    for (const E of this.engines) {
      const R = E.reg;
      if (!E.alive) { E.deadT += dt; continue; }
      if (R.alive <= 0 || R.state === R_GONE) { this.killEngine(E); continue; }
      E.x = R.ax; E.z = R.az; E.fx = R.fx; E.fz = R.fz;
      if (R.state !== R_FORMED) { E.throwT = -1; continue; }
      E.reload -= dt;
      if (E.throwT >= 0) {
        E.throwT += dt;
        if (!E.released && E.throwT >= 0.55) {
          E.released = true;
          this.launchStone(E);
        }
        if (E.throwT > 1.6) E.throwT = -1;
        continue;
      }
      if (R.moving || E.reload > 0) continue;
      let T = E.target;
      if (T && T.reg && (T.reg.alive <= 0 || T.reg.state === R_GONE)) T = null;
      if (T && T.struct && !T.struct.alive) T = null;
      if (!T) T = this.autoEngineTarget(E);
      E.target = T;
      if (!T) continue;
      const tx = T.reg ? T.reg.cx : T.x, tz = T.reg ? T.reg.cz : T.z;
      const d = Math.hypot(tx - E.x, tz - E.z);
      if (d > ENGINE.range || d < ENGINE.minRange) {
        if (d > ENGINE.range && E.team === 1) { E.target = null; }
        continue;
      }
      // swing round to aim, then throw
      const fx = (tx - E.x) / d, fz = (tz - E.z) / d;
      R.mfx = fx; R.mfz = fz;
      if (R.fx * fx + R.fz * fz < 0.97) continue;
      E.aimX = tx; E.aimZ = tz;
      E.throwT = 0; E.released = false;
      E.reload = ENGINE.reload * (E.reloadMul || 1) * (0.95 + this.rng() * 0.15);
      this.emit('engineWind', E.x, E.z, E.team, 0);
    }
  }

  launchStone(E) {
    const S = this.stones.find((s) => !s.active);
    if (!S) return;
    const W = this.world;
    const T = E.target;
    let tx = E.aimX, tz = E.aimZ;
    if (T && T.reg) { tx = T.reg.cx + T.reg.fx * 0.2; tz = T.reg.cz + T.reg.fz * 0.2; }
    const d = Math.hypot(tx - E.x, tz - E.z);
    const spread = T && T.struct ? 0.25 : 0.4 + d * 0.035;
    const a = this.rng() * 6.283, r = Math.sqrt(this.rng()) * spread;
    tx += Math.cos(a) * r; tz += Math.sin(a) * r;
    S.active = true; S.team = E.team; S.eng = E; S.struct = T && T.struct ? T.struct : null;
    S.x0 = E.x - E.fx * 0.9; S.z0 = E.z - E.fz * 0.9; S.y0 = W.height(E.x, E.z) + 2.4;
    S.x1 = tx; S.z1 = tz; S.y1 = W.height(tx, tz) + (S.struct ? WALL_TOP * 0.6 : 0);
    S.t0 = this.time; S.dur = ENGINE.flight + d * 0.03; S.h = 4 + d * 0.22;
    E.shots++;
    this.emit('stoneLaunch', E.x, E.z, E.team, 0);
  }

  updateStones() {
    const now = this.time;
    for (const S of this.stones) {
      if (!S.active || now - S.t0 < S.dur) continue;
      S.active = false;
      const x = S.x1, z = S.z1;
      // smash a wall section?
      const W = this.world;
      let hitWall = false;
      if (W.sections && x > WALL_X0 - 0.7 && x < WALL_X1 + 0.7) {
        const s = W.sectionAt(z);
        if (s && s.alive && s.hp > 0) {
          s.hp -= 1;
          hitWall = true;
          this.emit('wallHit', x, z, s.hp, 0);
          if (s.hp <= 0) { s.alive = false; s.downT = now; this.emit('wallBreak', (s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2, s.kind === 'gate' ? 1 : 0, 0); }
        }
      }
      // splash
      const head = this.gridHead, next = this.gridNext;
      const r = ENGINE.splash;
      const hit = this._stoneHit || (this._stoneHit = new Set());
      hit.clear();
      let c0 = Math.floor(x - r - GX0), c1 = Math.floor(x + r - GX0), r0 = Math.floor(z - r - GZ0), r1 = Math.floor(z + r - GZ0);
      if (c0 < 0) c0 = 0; if (c1 >= GW) c1 = GW - 1; if (r0 < 0) r0 = 0; if (r1 >= GH) r1 = GH - 1;
      for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) {
        for (let j = head[cx + cz * GW]; j >= 0; j = next[j]) {
          if (this.team[j] === S.team) continue;
          if (this.mode[j] === M_DEAD || this.mode[j] === M_GONE) continue;
          const dx = this.x[j] - x, dz = this.z[j] - z;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d > r) continue;
          if (this.perch[j] > 0.5 && !hitWall) continue;
          // deadly where it lands, a knock and a fright further out
          const f = 1 - d / r;
          const dmg = ENGINE.dmg * f * f * STONE_VS[this.type[j]];
          hit.add(this.reg[j]);
          this.hurt(j, dmg, x, z, 2);
        }
      }
      for (const rid of hit) { const R = this.regs[rid]; R.morale -= 7; R.lastShot = now; }
      this.emit('stoneHit', x, z, hitWall ? 1 : 0, hit.size);
    }
  }

  // Armies lose heart as a whole when they have lost most of their men.
  updateArmyMorale(dt) {
    if (this.tickN % 30 !== 0) return;
    for (let team = 0; team < 2; team++) {
      let alive = 0;
      for (const R of this.regs) if (R.team === team && R.state === R_FORMED) alive += R.alive;
      const frac = this.startCount[team] ? alive / this.startCount[team] : 1;
      this.armyMoraleDrain[team] = frac < 0.4 ? (0.4 - frac) * 12 : 0;
      if (this.armyMoraleDrain[team] > 0) {
        for (const R of this.regs) if (R.team === team && R.state === R_FORMED) R.morale -= this.armyMoraleDrain[team] * 0.5;
      }
    }
  }

  // ---- queries for the game, the AI and the drawing side ----------------------------------
  strength(team) {
    let n = 0;
    for (const R of this.regs) if (R.team === team && R.state === R_FORMED) n += R.alive;
    return n;
  }
  aliveCount(team) {
    let n = 0;
    for (const R of this.regs) if (R.team === team && R.state !== R_GONE) n += R.alive;
    return n;
  }
  formedRegs(team) {
    let n = 0;
    for (const R of this.regs) if (R.team === team && R.state === R_FORMED && R.alive > 0) n++;
    return n;
  }

  // Nearest soldier of a team to a point: [regiment, distance] or [null, Infinity].
  nearestReg(x, z, team, r) {
    let best = null, bd = r * r;
    for (const R of this.regs) {
      if (R.state === R_GONE || R.alive <= 0 || R.team !== team) continue;
      for (const i of R.members) {
        const m = this.mode[i];
        if (m === M_DEAD || m === M_GONE) continue;
        const dx = this.x[i] - x, dz = this.z[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; best = R; }
      }
    }
    return [best, best ? Math.sqrt(bd) : Infinity];
  }

  regAt(x, z, team, r = 1.2) {
    let best = null, bd = r * r;
    for (const R of this.regs) {
      if (R.state === R_GONE || R.alive <= 0) continue;
      if (team !== undefined && R.team !== team) continue;
      // nearest soldier of the regiment
      for (const i of R.members) {
        const m = this.mode[i];
        if (m === M_DEAD || m === M_GONE) continue;
        const dx = this.x[i] - x, dz = this.z[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; best = R; }
      }
    }
    return best;
  }
}
