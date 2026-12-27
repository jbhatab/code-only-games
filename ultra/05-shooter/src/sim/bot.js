// The built in player. It reads the game like a player reads the screen and drives the same Input object that the
// keyboard, mouse and touch controls drive: stick, look deltas, buttons. Nothing else.

import { clamp, wrapAngle } from '../core/util.js';
import { WEAPONS } from './weapons.js';

export class Bot {
  constructor(game) {
    this.game = game; this.on = false;
    this.strafe = 1; this.strafeT = 0; this.target = null; this.part = -1; this.retarget = 0;
    this.stuckT = 0; this.lastX = 0; this.lastZ = 0; this.noiseX = 0; this.noiseY = 0; this.noiseT = 0;
    this.slideCd = 2; this.jumpCd = 1; this.dodgeCd = 0; this.wantWeapon = 0; this.weaponCd = 0; this.holdLance = false;
    this.goalX = 0; this.goalZ = 0; this.mode = 'fight';
  }

  setOn(on) {
    this.on = on;
    const inp = this.game.input;
    if (on) { inp.source = 'bot'; inp.assist = false; inp.clearAll(); }
    else { inp.source = 'kb'; inp.clearAll(); }
  }

  update(dt) {
    const g = this.game, p = g.player, inp = g.input, w = g.world;
    if (!p.alive) { inp.clearAll(); return; }
    inp.source = 'bot'; inp.assist = false;
    const ex = p.x, ey = p.y + p.eye, ez = p.z;

    // ---------- choose a target ----------
    this.retarget -= dt;
    if (this.retarget <= 0 || !this.target || !this.target.alive || !this.target.attached[this.part]) {
      this.retarget = 0.35;
      this.pickTarget(ex, ey, ez);
    }
    const tg = this.target;
    let tx = 0, ty = 0, tz = 0, dist = 99;
    if (tg) {
      const i = this.part;
      tx = tg.pc[i * 3]; ty = tg.pc[i * 3 + 1]; tz = tg.pc[i * 3 + 2];
      if (tg.T.parts[i].cap) { tx = (tx + tg.pb[i * 3]) / 2; ty = (ty + tg.pb[i * 3 + 1]) / 2; tz = (tz + tg.pb[i * 3 + 2]) / 2; }
      dist = Math.hypot(tx - ex, ty - ey, tz - ez);
    }

    // ---------- aim like a hand on a mouse ----------
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noiseT = 0.25 + Math.random() * 0.3; this.noiseX = (Math.random() - 0.5) * 0.04; this.noiseY = (Math.random() - 0.5) * 0.03; }
    let aimErr = 9;
    if (tg) {
      const wantYaw = Math.atan2(-(tx - ex), -(tz - ez));
      const wantPitch = Math.atan2(ty - ey, Math.hypot(tx - ex, tz - ez));
      const dyaw = wrapAngle(wantYaw - p.yaw), dp = wantPitch - p.pitch;
      aimErr = Math.hypot(dyaw, dp);
      const close = aimErr < 0.15;
      const k = close ? 0.32 : 0.2;
      const maxTurn = 10 * dt;
      inp.lookDX = -clamp(dyaw * k + (close ? 0 : this.noiseX * 0.2), -maxTurn, maxTurn);
      inp.lookDY = -clamp(dp * k + (close ? 0 : this.noiseY * 0.2), -maxTurn, maxTurn);
    } else {
      // look around toward the middle of the hall
      const wantYaw = Math.atan2(p.x, p.z);
      inp.lookDX = -clamp(wrapAngle(wantYaw - p.yaw) * 0.05, -0.05, 0.05);
      inp.lookDY = -clamp((0.05 - p.pitch) * 0.1, -0.05, 0.05);
    }

    // ---------- weapon ----------
    const ar = g.arsenal;
    this.weaponCd -= dt;
    if (tg && this.weaponCd <= 0) {
      let want = 0;
      const heavy = tg.typeName === 'smelter' || tg.typeName === 'lancer' || tg.T.boss;
      if (dist < 8.5 && !tg.T.boss && ar.st[1].ammo + ar.st[1].reserve > 0) want = 1;
      else if (heavy && ar.st[2].heat < 0.55 && ar.st[2].venting <= 0) want = 2;
      else if (dist > 26 && ar.st[2].heat < 0.4) want = 2;
      if (want === 0 && ar.st[0].ammo + ar.st[0].reserve <= 0) want = ar.st[1].ammo + ar.st[1].reserve > 0 ? 1 : 2;
      if (want !== ar.want) { inp.select = want; this.weaponCd = 1.1; }
    }

    // ---------- fire ----------
    const cur = ar.cur, s = ar.st[cur];
    let tol = 0.03;
    if (tg) tol = Math.max(0.018, Math.atan(tg.T.parts[this.part].r / Math.max(dist, 0.5)) * 1.1);
    const vis = tg && w.los(ex, ey, ez, tx, ty, tz);
    if (cur === 2) {
      // hold to charge, release when charged and on target
      if (vis && aimErr < 0.4 && s.venting <= 0) {
        inp.fire = !(s.charge >= 0.95 && aimErr < tol);
      } else inp.fire = s.charge > 0 && s.charge < 0.95 && vis;
      if (s.heat > 0.75 && s.charge === 0 && s.venting <= 0) inp.reload = true;
    } else {
      inp.fire = !!(vis && aimErr < tol * (cur === 1 ? 2.2 : 1.4) && dist < WEAPONS[cur].range);
    }
    if (!tg && cur !== 2 && s.ammo < WEAPONS[cur].mag * 0.5 && s.reserve > 0) inp.reload = true;

    // ---------- movement ----------
    let mx = 0, mz = 0;
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafeT = 1.2 + Math.random() * 1.8; this.strafe = Math.random() < 0.5 ? -1 : 1; }
    const hot = p.temp > 55;
    const pk = hot ? this.nearestPickup('cool') : (ar.needsAmmo() && ar.st[0].reserve < 60 ? this.nearestPickup('ammo') : null);
    if (pk && Math.hypot(pk.x - p.x, pk.z - p.z) < 16) {
      mx = pk.x - p.x; mz = pk.z - p.z;
    } else if (tg) {
      const want = cur === 1 ? 6 : cur === 2 ? 15 : 11;
      const hx = tx - p.x, hz = tz - p.z, hd = Math.hypot(hx, hz) || 1;
      const radial = clamp((hd - want) / 4, -1, 1);
      mx = hx / hd * radial + (-hz / hd) * this.strafe * 0.9;
      mz = hz / hd * radial + (hx / hd) * this.strafe * 0.9;
      if (tg.T.boss) {
        // circle the boss on the floor ring between the pit and the pistons
        const r = Math.hypot(p.x, p.z) || 1;
        const wantR = 10.5;
        mx = p.x / r * clamp((wantR - r) / 3, -1, 1) + (-p.z / r) * this.strafe;
        mz = p.z / r * clamp((wantR - r) / 3, -1, 1) + (p.x / r) * this.strafe;
      }
    } else {
      // wander toward the middle ring
      const r = Math.hypot(p.x, p.z) || 1;
      mx = -p.z / r + p.x / r * clamp((11 - r) / 4, -1, 1); mz = p.x / r + p.z / r * clamp((11 - r) / 4, -1, 1);
    }
    // stay inside the hall and off the balconies' edges by pulling to the ring
    const R = Math.hypot(p.x, p.z);
    if (Math.abs(p.x) > 17 || Math.abs(p.z) > 17) { mx -= p.x / R * 0.8; mz -= p.z / R * 0.8; }
    // repel from danger: pit, open channels, puddles, pour streams, other machines up close
    const rep = this.danger(p.x, p.z, p.y);
    mx += rep[0] * 2.2; mz += rep[1] * 2.2;
    for (const e of g.enemies.list) {
      if (!e.alive || e.T.boss) continue;
      const dx = p.x - e.x, dz = p.z - e.z, d2 = dx * dx + dz * dz;
      const near = e.typeName === 'welder' ? 16 : e.typeName === 'smelter' ? 36 : 4;
      if (d2 < near && d2 > 0.01) { const d = Math.sqrt(d2); mx += dx / d * 0.9; mz += dz / d * 0.9; }
    }
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml; mz /= ml;
    // look ahead: never walk into slag; jump the channels
    const sp = Math.max(p.speedH, 5);
    const ax = p.x + mx * sp * 0.25, az = p.z + mz * sp * 0.25;
    if (p.grounded && w.slagAt(ax, az, p.y + 0.3)) {
      const far = p.x + mx * 3.6, farz = p.z + mz * 3.6;
      if (!w.slagAt(far, farz, p.y + 0.3) && Math.abs(w.groundAt(far, farz, p.y + 0.5) - p.y) < 0.6 && this.jumpCd <= 0) { inp.jump = true; this.jumpCd = 0.6; }
      else { const t = mx; mx = -mz * this.strafe; mz = t * this.strafe; }
    }
    // pulled into the air over slag: double jump to safety
    if (!p.grounded && p.vy < 0 && p.airJumps > 0 && w.slagAt(p.x + p.vx * 0.3, p.z + p.vz * 0.3, p.y + 0.3)) inp.jump = true;
    // convert world direction to stick
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    inp.moveY = mx * fx + mz * fz; inp.moveX = mx * rx + mz * rz;

    // stuck against something: jump over it or change direction
    this.jumpCd -= dt; this.slideCd -= dt; this.dodgeCd -= dt;
    const moved = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
    this.lastX = p.x; this.lastZ = p.z;
    if (moved < 0.02 && p.grounded) this.stuckT += dt; else this.stuckT = 0;
    if (this.stuckT > 0.35 && this.jumpCd <= 0) { inp.jump = true; this.jumpCd = 0.5; this.strafe = -this.strafe; this.stuckT = 0; }
    if (p.hitWall && !p.grounded && p.airJumps > 0 && p.vy < 1) inp.jump = true;

    // ---------- dodge ----------
    if (this.dodgeCd <= 0 && p.dashCharges > 0) {
      const thr = this.threat();
      if (thr) {
        // dash across the threat
        const tl = Math.hypot(thr[0], thr[1]) || 1;
        let dx = -thr[1] / tl, dz = thr[0] / tl;
        if (this.danger(p.x + dx * 4, p.z + dz * 4, p.y)[2] > 0) { dx = -dx; dz = -dz; }
        inp.moveY = dx * fx + dz * fz; inp.moveX = dx * rx + dz * rz;
        inp.dash = true; this.dodgeCd = 0.5;
      }
    }
    // style: slides when running forward, the odd double jump
    if (p.grounded && p.speedH > 8 && inp.moveY > 0.7 && this.slideCd <= 0 && !w.slagAt(p.x + mx * 5, p.z + mz * 5, p.y + 0.3)) {
      inp.slide = true; this.slideCd = 2.5 + Math.random() * 2;
    }
    if (tg && ty - ey > 2.5 && p.grounded && this.jumpCd <= 0 && Math.random() < dt * 0.8) { inp.jump = true; this.jumpCd = 1.2; this.dj = 0.35; }
    if (this.dj > 0) { this.dj -= dt; if (this.dj <= 0 && !p.grounded) inp.jump = true; }
    inp.jumpHeld = false; inp.slideHeld = false;
  }

  pickTarget(ex, ey, ez) {
    const g = this.game, w = g.world;
    let best = null, bp = -1, bs = -1e9;
    for (const e of g.enemies.list) {
      if (!e.alive) continue;
      if (e.T.boss && (e.intro || e.dying)) continue;
      for (let i = 0; i < e.n; i++) {
        if (!e.attached[i]) continue;
        const pd = e.T.parts[i];
        if (pd.nohit) continue;
        if (e.T.boss) { if (!pd.target || (pd.group === 'core' && e.shielded)) continue; }
        else if (pd.group !== 'core') continue;
        const cx = e.pc[i * 3], cy = e.pc[i * 3 + 1], cz = e.pc[i * 3 + 2];
        const d = Math.hypot(cx - ex, cy - ey, cz - ez);
        let s = -d;
        if (pd.mult > 1.5) s += 3;
        if (e.typeName === 'lancer' && e.state === 'charge') s += 25;
        if (e.typeName === 'welder' && d < 9) s += 12;
        if (e.typeName === 'tick' && d < 6) s += 10;
        if (e === this.target) s += 4;
        if (e.T.boss && g.enemies.count > 2 && d > 9) s -= 6;
        if (s <= bs) continue;
        if (!w.los(ex, ey, ez, cx, cy, cz)) continue;
        bs = s; best = e; bp = i;
      }
    }
    this.target = best; this.part = bp;
  }

  nearestPickup(kind) {
    const p = this.game.player;
    let best = null, bd = 1e9;
    for (const k of this.game.pickups.pool) {
      if (!k.on || k.kind !== kind) continue;
      const d = Math.hypot(k.x - p.x, k.z - p.z);
      if (d < bd && Math.abs(k.y - p.y) < 3) { bd = d; best = k; }
    }
    return best;
  }

  // repulsion vector [x, z, inside] from hazards around (x,z)
  danger(x, z, y) {
    const g = this.game, w = g.world, out = this._d || (this._d = [0, 0, 0]);
    out[0] = 0; out[1] = 0; out[2] = 0;
    const onFloor = y < 1;
    if (onFloor) {
      // the pit
      const ax = Math.abs(x), az = Math.abs(z);
      if (ax < 7.5 && az < 7.5) { const r = Math.hypot(x, z) || 1; const f = (7.5 - Math.max(ax, az)) / 2.5; out[0] += x / r * f; out[1] += z / r * f; if (ax < 5.2 && az < 5.2) out[2] = 1; }
      // open channels
      if (w.gratesOpen > 0.5) {
        if (ax < 3 && az > 4) { out[0] += Math.sign(x || 1) * (3 - ax) / 2; if (ax < 1.4) out[2] = 1; }
        if (az < 3 && ax > 4) { out[1] += Math.sign(z || 1) * (3 - az) / 2; if (az < 1.4) out[2] = 1; }
      }
    }
    for (const p of w.puddles) {
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1;
      if (d < p.r + 1.5 && Math.abs(y - p.y) < 1) { out[0] += dx / d * (p.r + 1.5 - d); out[1] += dz / d * (p.r + 1.5 - d); if (d < p.r) out[2] = 1; }
    }
    const b = g.bossCtl;
    if (g.boss && g.boss.alive) {
      for (let a = 0; a < 2; a++) {
        if (b.pourAmt[a] < 0.2) continue;
        const L = b.ladle[a], dx = x - L[0], dz = z - L[2], d = Math.hypot(dx, dz) || 1;
        if (d < 4) { out[0] += dx / d * (4 - d) * 1.5; out[1] += dz / d * (4 - d) * 1.5; if (d < 1.5) out[2] = 1; }
      }
    }
    return out;
  }

  // the most urgent incoming threat direction, or null
  threat() {
    const g = this.game, p = g.player;
    const px = p.x, py = p.y + 0.9, pz = p.z;
    for (const pr of g.projectiles.pool) {
      if (!pr.on) continue;
      const rx = px - pr.x, ry = py - pr.y, rz = pz - pr.z;
      const vv = pr.vx * pr.vx + pr.vy * pr.vy + pr.vz * pr.vz || 1;
      const t = (rx * pr.vx + ry * pr.vy + rz * pr.vz) / vv;
      if (t < 0 || t > 0.45) continue;
      const cx = pr.x + pr.vx * t - px, cy = pr.y + pr.vy * t - py, cz = pr.z + pr.vz * t - pz;
      if (cx * cx + cy * cy + cz * cz < 1.4 && Math.random() < 0.75) return [pr.vx, pr.vz];
    }
    for (const e of g.enemies.list) {
      if (!e.alive) continue;
      if (e.typeName === 'lancer' && e.state === 'charge' && e.t > 1.0 && e.t < 1.4) return [px - e.x, pz - e.z];
      if (e.typeName === 'welder' && e.state === 'windup' && e.t > 0.3 && Math.hypot(px - e.x, pz - e.z) < 4.5) return [px - e.x, pz - e.z];
      if (e.typeName === 'tick' && e.state === 'leap' && e.t < 0.2 && Math.hypot(px - e.x, pz - e.z) < 3 && Math.random() < 0.3) return [px - e.x, pz - e.z];
    }
    const b = g.bossCtl;
    if (b.beamOn && b.beamO) {
      const dx = b.beamX - px, dz = b.beamZ - pz;
      if (dx * dx + dz * dz < 4 && Math.random() < 0.3) return [b.beamD[0], b.beamD[2]];
    }
    return null;
  }
}
