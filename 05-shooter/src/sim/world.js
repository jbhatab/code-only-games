// The foundry hall as collision: axis aligned boxes, some of them moving (pistons, bridges, channel grates).
// Units are metres, Y is up. The hall is a 44 m square; the casting pit sits in the middle.

import { clamp, smooth } from '../core/util.js';

export const HALF = 22; // inner half size of the hall
export const WALL_H = 17;
export const BALC_Y = 5.5; // balcony walkway top
export const BALC_IN = 17.5; // balcony inner edge (|x| or |z|)
export const PIT = 5; // pit half size
export const CH = 1.25; // channel half width
export const SLAG_PIT_Y = -1.6;
export const SLAG_CH_Y = -1.0;

let boxId = 0;
export class Box {
  constructor(x0, y0, z0, x1, y1, z1, kind, surface) {
    this.id = boxId++;
    this.x0 = x0; this.y0 = y0; this.z0 = z0; this.x1 = x1; this.y1 = y1; this.z1 = z1;
    this.kind = kind; // floor wall ceiling balcony piston bridge grate slag
    this.surface = surface || 'concrete';
    this.dx = 0; this.dy = 0; this.dz = 0; // movement this tick (for carrying)
    this.solid = true;
    this.slag = kind === 'slag';
  }
  set(x0, y0, z0, x1, y1, z1) {
    this.dx = x0 - this.x0; this.dy = y1 - this.y1; this.dz = z0 - this.z0;
    this.x0 = x0; this.y0 = y0; this.z0 = z0; this.x1 = x1; this.y1 = y1; this.z1 = z1;
  }
}

// Arena layouts, one per wave. Piston heights are tops (m), grates open means the slag channels are exposed.
export const LAYOUTS = [
  { name: 'FLOOR', pistons: [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1], bridges: false, grates: false },
  { name: 'PISTONS', pistons: [3.2, 1.1, 3.2, 1.1, 3.2, 1.1, 3.2, 1.1], bridges: true, grates: false },
  { name: 'CHANNELS', pistons: [2.2, 4.0, 2.2, 4.0, 2.2, 4.0, 2.2, 4.0], bridges: true, grates: true },
  { name: 'SPIRAL', pistons: [1.2, 2.0, 2.8, 3.6, 4.4, 5.2, 4.4, 3.6], bridges: true, grates: true },
  { name: 'TOWERS', pistons: [4.2, 2.4, 4.2, 2.4, 4.2, 2.4, 4.2, 2.4], bridges: false, grates: true },
  { name: 'HEART', pistons: [2.6, 4.6, 2.6, 4.6, 2.6, 4.6, 2.6, 4.6], bridges: false, grates: false },
];

export const PISTON_POS = [
  [-9, -14], [9, -14], [14, -9], [14, 9], [9, 14], [-9, 14], [-14, 9], [-14, -9],
];
export const PISTON_HALF = 1.7;

export class World {
  constructor() {
    this.boxes = [];
    this.pistons = [];
    this.bridges = [];
    this.grates = [];
    this.layoutFrom = 0; this.layoutTo = 0; this.layoutT = 1; // 0..1 transition
    this.transitionDur = 3.2;
    this.pads = [];
    this.spawns = { floor: [], balcony: [], air: [], perch: [] };
    this.puddles = []; // temporary slag puddles {x,y,z,r,t}
    this.build();
  }

  add(b) { this.boxes.push(b); return b; }

  build() {
    const H = HALF, T = 4; // wall thickness
    // floor quadrants (two boxes each, around pit and channels)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const a = (v0, v1, s) => (s > 0 ? [v0, v1] : [-v1, -v0]);
      const [ax0, ax1] = a(CH, H, sx), [az0, az1] = a(PIT, H, sz);
      this.add(new Box(ax0, -4, az0, ax1, 0, az1, 'floor'));
      const [bx0, bx1] = a(PIT, H, sx), [bz0, bz1] = a(CH, PIT, sz);
      this.add(new Box(bx0, -4, bz0, bx1, 0, bz1, 'floor'));
    }
    // slag: pit and four channels
    this.add(new Box(-PIT, -6, -PIT, PIT, SLAG_PIT_Y, PIT, 'slag', 'slag'));
    this.add(new Box(PIT, -6, -CH, H, SLAG_CH_Y, CH, 'slag', 'slag'));
    this.add(new Box(-H, -6, -CH, -PIT, SLAG_CH_Y, CH, 'slag', 'slag'));
    this.add(new Box(-CH, -6, PIT, CH, SLAG_CH_Y, H, 'slag', 'slag'));
    this.add(new Box(-CH, -6, -H, CH, SLAG_CH_Y, -PIT, 'slag', 'slag'));
    // channel grates (movers: sink into the slag when the channels open)
    const gr = [[PIT, -CH, H, CH], [-H, -CH, -PIT, CH], [-CH, PIT, CH, H], [-CH, -H, CH, -PIT]];
    for (const g of gr) {
      const b = this.add(new Box(g[0], -0.3, g[1], g[2], 0, g[3], 'grate', 'steel'));
      b.base = g; this.grates.push(b);
    }
    // walls and ceiling
    this.add(new Box(H, -6, -H - T, H + T, WALL_H, H + T, 'wall'));
    this.add(new Box(-H - T, -6, -H - T, -H, WALL_H, H + T, 'wall'));
    this.add(new Box(-H, -6, H, H, WALL_H, H + T, 'wall'));
    this.add(new Box(-H, -6, -H - T, H, WALL_H, -H, 'wall'));
    this.add(new Box(-H - T, WALL_H, -H - T, H + T, WALL_H + 2, H + T, 'ceiling'));
    // balconies (a ring walkway): east and west full length, north and south between them
    const by0 = BALC_Y - 0.5, by1 = BALC_Y;
    this.add(new Box(BALC_IN, by0, -H, H, by1, H, 'balcony', 'steel'));
    this.add(new Box(-H, by0, -H, -BALC_IN, by1, H, 'balcony', 'steel'));
    this.add(new Box(-BALC_IN, by0, BALC_IN, BALC_IN, by1, H, 'balcony', 'steel'));
    this.add(new Box(-BALC_IN, by0, -H, BALC_IN, by1, -BALC_IN, 'balcony', 'steel'));
    // pistons
    for (let i = 0; i < 8; i++) {
      const [px, pz] = PISTON_POS[i];
      const b = this.add(new Box(px - PISTON_HALF, -4, pz - PISTON_HALF, px + PISTON_HALF, LAYOUTS[0].pistons[i], pz + PISTON_HALF, 'piston', 'steel'));
      b.index = i; this.pistons.push(b);
    }
    // bridges: four arms meeting over the pit at balcony height
    const bw = 1.4;
    const arms = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [ax, az] of arms) {
      const b = this.add(new Box(0, 0, 0, 0, 0, 0, 'bridge', 'steel'));
      b.ax = ax; b.az = az; b.bw = bw; this.bridges.push(b);
    }
    // central hub of the bridges (only solid when bridges are out)
    this.hub = this.add(new Box(-2.2, BALC_Y - 0.5, -2.2, 2.2, BALC_Y, 2.2, 'bridge', 'steel'));
    this.applyLayout(0, 0, 1);

    // jump pads near the corners launch toward the balconies
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      this.pads.push({ x: sx * 14.5, y: 0, z: sz * 14.5, r: 1.3, vx: sx * 3.2, vy: 16.8, vz: sz * 3.2, cool: 0 });
    }
    // spawn points
    for (const s of [-1, 1]) {
      this.spawns.floor.push([s * (H - 1.2), 0, -9], [s * (H - 1.2), 0, 9]);
      this.spawns.balcony.push([s * (H - 1.5), BALC_Y, -14], [s * (H - 1.5), BALC_Y, 14]);
    }
    this.spawns.floor.push([-9, 0, H - 1.2], [9, 0, H - 1.2]);
    this.spawns.balcony.push([-10, BALC_Y, H - 1.5], [10, BALC_Y, H - 1.5], [-10, BALC_Y, -H + 1.5], [10, BALC_Y, -H + 1.5]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      this.spawns.air.push([Math.cos(a) * 15, 13.5, Math.sin(a) * 15]);
    }
    // perches for lancers: balcony corners and mid edges
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.spawns.perch.push([sx * 19.8, BALC_Y, sz * 19.8]);
    for (const s of [-1, 1]) { this.spawns.perch.push([s * 19.8, BALC_Y, 0], [0, BALC_Y, s * 19.8]); }
  }

  // set geometry for a blend between layouts a and b at t (0..1)
  applyLayout(a, b, t) {
    const A = LAYOUTS[a], B = LAYOUTS[b];
    const k = smooth(clamp(t, 0, 1));
    for (let i = 0; i < 8; i++) {
      const p = this.pistons[i];
      // pistons move one after another for a mechanical feel
      const ki = smooth(clamp(k * 1.6 - i * 0.075, 0, 1));
      const top = A.pistons[i] + (B.pistons[i] - A.pistons[i]) * ki;
      p.set(p.x0, -4, p.z0, p.x1, top, p.z1);
    }
    const bo = (A.bridges ? 1 : 0) + ((B.bridges ? 1 : 0) - (A.bridges ? 1 : 0)) * k;
    this.bridgeOut = bo;
    for (const br of this.bridges) {
      // extend from the balcony edge (BALC_IN) toward the hub (2.2)
      const ext = 2.2 + (BALC_IN - 2.2) * (1 - bo);
      const y0 = BALC_Y - 0.5, y1 = BALC_Y;
      if (br.ax !== 0) {
        const x0 = br.ax > 0 ? ext : -BALC_IN - 0.01, x1 = br.ax > 0 ? BALC_IN + 0.01 : -ext;
        br.set(x0, y0, -br.bw, x1, y1, br.bw);
      } else {
        const z0 = br.az > 0 ? ext : -BALC_IN - 0.01, z1 = br.az > 0 ? BALC_IN + 0.01 : -ext;
        br.set(-br.bw, y0, z0, br.bw, y1, z1);
      }
      br.solid = bo > 0.02;
    }
    this.hub.solid = bo > 0.98;
    this.hub.visibleT = bo;
    const go = (A.grates ? 1 : 0) + ((B.grates ? 1 : 0) - (A.grates ? 1 : 0)) * k;
    this.gratesOpen = go;
    for (const g of this.grates) {
      const top = -go * 1.9;
      g.set(g.base[0], top - 0.3, g.base[1], g.base[2], top, g.base[3]);
      g.solid = go < 0.6;
    }
  }

  startTransition(to) {
    this.layoutFrom = this.layoutTo; this.layoutTo = to; this.layoutT = 0;
  }

  setLayoutNow(i) {
    this.layoutFrom = i; this.layoutTo = i; this.layoutT = 1;
    this.applyLayout(i, i, 1);
    for (const b of this.boxes) { b.dx = 0; b.dy = 0; b.dz = 0; }
  }

  tick(dt) {
    for (const b of this.boxes) { b.dx = 0; b.dy = 0; b.dz = 0; }
    if (this.layoutT < 1) {
      this.layoutT = Math.min(1, this.layoutT + dt / this.transitionDur);
      this.applyLayout(this.layoutFrom, this.layoutTo, this.layoutT);
    }
    for (const p of this.pads) p.cool = Math.max(0, p.cool - dt);
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const p = this.puddles[i]; p.t -= dt;
      if (p.t <= 0) this.puddles.splice(i, 1);
    }
  }

  get transitioning() { return this.layoutT < 1; }

  // Move an actor {x,y,z (feet), vx,vy,vz, r, h, grounded, ground} by its velocity with collision.
  // Returns nothing; writes flags on the actor: grounded, ground (box), hitWall, hitCeil, inSlag.
  moveActor(a, dt, stepH) {
    // ride the box we stand on
    const g = a.ground;
    if (g && a.grounded) { a.x += g.dx; a.z += g.dz; if (g.dy > 0 || a.y <= g.y1 + 0.05) a.y = Math.max(a.y + g.dy, g.y1); }
    a.hitWall = false; a.hitCeil = false; a.inSlag = false;
    const wasGround = a.grounded;
    // horizontal, axis by axis
    a.x += a.vx * dt; this.resolveAxis(a, 0, stepH, wasGround);
    a.z += a.vz * dt; this.resolveAxis(a, 2, stepH, wasGround);
    // vertical
    const prevY = a.y;
    a.y += a.vy * dt;
    a.grounded = false; a.ground = null;
    const r = a.r;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (!b.solid) continue;
      if (a.x + r <= b.x0 || a.x - r >= b.x1 || a.z + r <= b.z0 || a.z - r >= b.z1) continue;
      if (a.vy <= 0 && prevY >= b.y1 - 0.06 - Math.max(0, b.dy) && a.y < b.y1) {
        a.y = b.y1; a.vy = 0; a.grounded = true; a.ground = b;
      } else if (a.vy > 0 && prevY + a.h <= b.y0 + 0.01 && a.y + a.h > b.y0) {
        a.y = b.y0 - a.h; a.vy = 0; a.hitCeil = true;
      }
    }
    if (!a.grounded) {
      // standing still exactly on a top counts as grounded
      for (let i = 0; i < this.boxes.length; i++) {
        const b = this.boxes[i];
        if (!b.solid) continue;
        if (a.x + r <= b.x0 || a.x - r >= b.x1 || a.z + r <= b.z0 || a.z - r >= b.z1) continue;
        if (Math.abs(a.y - b.y1) < 0.02 && a.vy <= 0) { a.grounded = true; a.ground = b; a.y = b.y1; a.vy = 0; }
      }
    }
    if (a.ground && a.ground.slag) a.inSlag = true;
    // safety: never fall out of the world
    if (a.y < -8) { a.y = 1; a.vy = 0; }
  }

  resolveAxis(a, axis, stepH, wasGround) {
    const r = a.r;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (!b.solid) continue;
      if (a.x + r <= b.x0 || a.x - r >= b.x1 || a.z + r <= b.z0 || a.z - r >= b.z1) continue;
      if (a.y + a.h <= b.y0 || a.y >= b.y1 - 0.001) continue;
      // low ledge: step up when on the ground and there is room
      const rise = b.y1 - a.y;
      if (rise <= stepH && (wasGround || a.vy <= 0) && this.headRoom(a, b.y1)) { a.y = b.y1; continue; }
      if (rise <= 0.6 && b.dy > 0) { a.y = b.y1; continue; } // a rising piston lifts you
      if (axis === 0) {
        const pl = a.x + r - b.x0, pr = b.x1 - (a.x - r);
        if (pl < pr) { a.x = b.x0 - r - 0.001; if (a.vx > 0) a.vx = 0; } else { a.x = b.x1 + r + 0.001; if (a.vx < 0) a.vx = 0; }
      } else {
        const pl = a.z + r - b.z0, pr = b.z1 - (a.z - r);
        if (pl < pr) { a.z = b.z0 - r - 0.001; if (a.vz > 0) a.vz = 0; } else { a.z = b.z1 + r + 0.001; if (a.vz < 0) a.vz = 0; }
      }
      a.hitWall = true;
    }
  }

  headRoom(a, y) {
    const r = a.r;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (!b.solid) continue;
      if (a.x + r <= b.x0 || a.x - r >= b.x1 || a.z + r <= b.z0 || a.z - r >= b.z1) continue;
      if (b.y0 >= y + 0.01 && b.y0 < y + a.h) return false;
    }
    return true;
  }

  // Ray against all solid boxes. Writes into out {t, nx, ny, nz, box}. Returns true on a hit.
  raycast(ox, oy, oz, dx, dy, dz, maxT, out) {
    let best = maxT, hit = null, bnx = 0, bny = 0, bnz = 0;
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (!b.solid) continue;
      let t1 = (b.x0 - ox) * ix, t2 = (b.x1 - ox) * ix;
      let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2), nAxis = 0;
      t1 = (b.y0 - oy) * iy; t2 = (b.y1 - oy) * iy;
      let lo = Math.min(t1, t2); const hiY = Math.max(t1, t2);
      if (lo > tmin) { tmin = lo; nAxis = 1; }
      tmax = Math.min(tmax, hiY);
      t1 = (b.z0 - oz) * iz; t2 = (b.z1 - oz) * iz;
      lo = Math.min(t1, t2); const hiZ = Math.max(t1, t2);
      if (lo > tmin) { tmin = lo; nAxis = 2; }
      tmax = Math.min(tmax, hiZ);
      if (tmax < Math.max(tmin, 0) || tmin > best) continue;
      if (tmin < 0) continue; // started inside: ignore
      best = tmin; hit = b;
      bnx = nAxis === 0 ? -Math.sign(dx) : 0; bny = nAxis === 1 ? -Math.sign(dy) : 0; bnz = nAxis === 2 ? -Math.sign(dz) : 0;
    }
    if (!hit) return false;
    out.t = best; out.nx = bnx; out.ny = bny; out.nz = bnz; out.box = hit;
    return true;
  }

  // Clear line between two points?
  los(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    return !this.raycast(ax, ay, az, dx / d, dy / d, dz / d, d - 0.05, this._tmpHit || (this._tmpHit = {}));
  }

  // Highest solid top under (x,z) at or below yMax, within radius r. Returns -10 when nothing.
  groundAt(x, z, yMax, r = 0) {
    let best = -10, bb = null;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (!b.solid) continue;
      if (x + r <= b.x0 || x - r >= b.x1 || z + r <= b.z0 || z - r >= b.z1) continue;
      if (b.y1 <= yMax + 0.01 && b.y1 > best) { best = b.y1; bb = b; }
    }
    this.lastGround = bb;
    return best;
  }

  // is the walkable surface at x,z (below yMax) molten?
  slagAt(x, z, yMax) {
    this.groundAt(x, z, yMax);
    if (this.lastGround && this.lastGround.slag) return true;
    for (const p of this.puddles) {
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < p.r * p.r && Math.abs(yMax - p.y) < 1.5) return true;
    }
    return false;
  }

  puddleAt(x, y, z) {
    for (const p of this.puddles) {
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < p.r * p.r && Math.abs(y - p.y) < 0.6) return p;
    }
    return null;
  }

  inside(x, z, m = 0.5) { return Math.abs(x) < HALF - m && Math.abs(z) < HALF - m; }
}
