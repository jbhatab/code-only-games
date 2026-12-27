// Machine projectiles (bolts, molten globs) and pickups, both pooled.

const GRAV = 22;

export class Projectiles {
  constructor(game, cap = 128) {
    this.game = game;
    this.pool = [];
    for (let i = 0; i < cap; i++) this.pool.push({ on: false, kind: 'bolt', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, dmg: 0, owner: null, age: 0, id: i });
    this.active = 0;
  }
  reset() { for (const p of this.pool) p.on = false; this.active = 0; }
  spawn(kind, x, y, z, vx, vy, vz, dmg, owner) {
    for (const p of this.pool) {
      if (p.on) continue;
      p.on = true; p.kind = kind; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.dmg = dmg; p.owner = owner;
      p.life = kind === 'glob' ? 4 : 3; p.age = 0;
      this.game.emit('shot', x, y, z, vx, vy, vz, p);
      return p;
    }
    return null;
  }
  update(dt) {
    const g = this.game, w = g.world, pl = g.player, hit = g.tmpHit;
    let n = 0;
    for (const p of this.pool) {
      if (!p.on) continue;
      n++;
      p.age += dt; p.life -= dt;
      if (p.kind === 'glob') p.vy -= GRAV * dt;
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) || 1;
      const step = sp * dt;
      const dx = p.vx / sp, dy = p.vy / sp, dz = p.vz / sp;
      // player hit: closest approach of the step segment to the player's capsule axis
      if (pl.alive && g.phase === 'play') {
        const r = p.kind === 'glob' ? 0.75 : 0.55;
        const cx = pl.x, cz = pl.z;
        // sample the segment at 3 points
        for (let k = 1; k <= 3; k++) {
          const t = step * k / 3;
          const qx = p.x + dx * t, qy = p.y + dy * t, qz = p.z + dz * t;
          const ex = qx - cx, ez = qz - cz;
          if (ex * ex + ez * ez < r * r && qy > pl.y - 0.1 && qy < pl.y + pl.h + 0.15) {
            g.hurtPlayer(p.dmg, p.x, p.y, p.z, p.kind);
            if (p.kind === 'glob') this.splash(p, qx, qy, qz, false);
            else g.emit('impact', qx, qy, qz, -dx, -dy, -dz, null, 2);
            p.on = false; break;
          }
        }
        if (!p.on) continue;
      }
      if (w.raycast(p.x, p.y, p.z, dx, dy, dz, step, hit)) {
        const hx = p.x + dx * hit.t, hy = p.y + dy * hit.t, hz = p.z + dz * hit.t;
        if (p.kind === 'glob') this.splash(p, hx, hy, hz, hit.ny > 0.5);
        else g.emit('impact', hx, hy, hz, hit.nx, hit.ny, hit.nz, hit.box, 2);
        p.on = false; continue;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.life <= 0 || p.y < -6) p.on = false;
    }
    this.active = n;
  }
  splash(p, x, y, z, ground) {
    const g = this.game, pl = g.player;
    const dx = pl.x - x, dz = pl.z - z, dy = pl.y + 0.5 - y;
    if (dx * dx + dz * dz < 2.2 * 2.2 && Math.abs(dy) < 1.6 && pl.alive) g.hurtPlayer(6, x, y, z, 'splash');
    if (ground || true) {
      const gy = g.world.groundAt(x, z, y + 0.3);
      if (gy > -5 && !(g.world.lastGround && g.world.lastGround.slag)) g.world.puddles.push({ x, y: gy, z, r: 1.7, t: 4.5, max: 4.5 });
    }
    g.emit('splash', x, y, z, 0, 1, 0, null);
  }
}

export class Pickups {
  constructor(game, cap = 40) {
    this.game = game;
    this.pool = [];
    for (let i = 0; i < cap; i++) this.pool.push({ on: false, kind: 'cool', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, id: i });
  }
  reset() { for (const p of this.pool) p.on = false; }
  spawn(kind, x, y, z) {
    for (const p of this.pool) {
      if (p.on) continue;
      p.on = true; p.kind = kind; p.x = x; p.y = y + 0.4; p.z = z; p.t = 0;
      p.vx = (Math.random() - 0.5) * 3; p.vz = (Math.random() - 0.5) * 3; p.vy = 4 + Math.random() * 2;
      return p;
    }
    return null;
  }
  update(dt) {
    const g = this.game, w = g.world, pl = g.player;
    for (const p of this.pool) {
      if (!p.on) continue;
      p.t += dt;
      const dx = pl.x - p.x, dy = (pl.y + 0.9) - p.y, dz = pl.z - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const want = (p.kind === 'cool' && pl.temp > 1) || (p.kind === 'ammo' && g.arsenal.needsAmmo());
      if (pl.alive && want && d2 < 3.2 * 3.2) {
        // magnet
        const d = Math.sqrt(d2) || 1;
        p.vx += dx / d * 40 * dt; p.vy += dy / d * 40 * dt; p.vz += dz / d * 40 * dt;
        p.vx *= 0.9; p.vy *= 0.9; p.vz *= 0.9;
        if (d < 0.9) { g.collect(p); p.on = false; continue; }
      } else {
        p.vy -= 18 * dt;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const gy = w.groundAt(p.x, p.z, p.y + 0.5);
      if (p.y < gy + 0.35) {
        p.y = gy + 0.35; p.vy = Math.abs(p.vy) * 0.3; p.vx *= 0.8; p.vz *= 0.8;
        if (w.lastGround && w.lastGround.slag) { p.on = false; g.emit('fizzle', p.x, p.y, p.z, 0, 0, 0, null); continue; }
      }
      if (p.t > 22) p.on = false;
    }
  }
}
