// The Vermilion Count: the enemy commander. Holds a line, shields his bows, and swings his
// knights wide round whichever flank of yours is weakest.
import { UNIT, T_INF, T_ARCH, T_CAV, T_CREW, FIELD } from './config.js';
import { R_FORMED, R_GONE, O_ATTACK, O_HOLD } from './sim.js';
import { clamp } from './util.js';
import { WALL_X0, WALL_X1 } from './world.js';

const TEAM = 1, FOE = 0;

export class EnemyAI {
  constructor(sim, world) {
    this.sim = sim;
    this.world = world;
    this.plan = {};
    this.think = 0;
    this.phase = 'wait';
    this.time = 0;
    this.flankNotes = []; // {t, side, path:[x,z,...]} for the drawing side
    this.onNote = null;
  }

  setup(plan) {
    this.plan = Object.assign({ wait: 6, trigger: 13, flankDelay: 14, aggression: 1, style: 'field' }, plan);
    this.phase = 'wait';
    this.think = 0;
    this.time = 0;
    this.flankNotes.length = 0;
    for (const R of this.sim.regs) if (R.team === TEAM) R.ai = { state: 'idle', strikes: 0, t: 0 };
  }

  mine() { return this.sim.regs.filter((R) => R.team === TEAM && R.state === R_FORMED && R.alive > 0); }
  foes() { return this.sim.regs.filter((R) => R.team === FOE && R.state !== R_GONE && R.alive > 0); }

  update(dt) {
    this.time += dt;
    this.think -= dt;
    if (this.think > 0) return;
    this.think = 0.5;
    const foes = this.foes().filter((R) => R.state === R_FORMED);
    const mine = this.mine();
    if (!foes.length || !mine.length) return;
    if (this.plan.style === 'castle') this.castle(mine, foes);
    else this.field(mine, foes);
  }

  // ---- open field ---------------------------------------------------------------------------
  field(mine, foes) {
    const sim = this.sim;
    let px = 0, pz = 0, pn = 0;
    for (const R of foes) { px += R.cx * R.alive; pz += R.cz * R.alive; pn += R.alive; }
    px /= pn; pz /= pn;
    let ex = 0, ez = 0, en = 0;
    for (const R of mine) { ex += R.cx * R.alive; ez += R.cz * R.alive; en += R.alive; }
    ex /= en; ez /= en;
    let dx = px - ex, dz = pz - ez;
    const dist = Math.hypot(dx, dz) || 1;
    dx /= dist; dz /= dist;

    const minGap = this.closestGap(mine, foes);
    if (this.phase === 'wait' && (this.time > this.plan.wait || minGap < this.plan.trigger)) this.phase = 'advance';

    const line = mine.filter((R) => R.type === T_INF && R.ai.role !== 'reserve');
    const reserve = mine.filter((R) => R.ai.role === 'reserve');
    const bows = mine.filter((R) => R.type === T_ARCH && !R.garrison);
    const knights = mine.filter((R) => R.type === T_CAV);

    this.cx = ex; this.cz = ez; this.dx = dx; this.dz = dz;
    if (this.phase === 'advance') {
      for (const R of line) this.lineInfantry(R, foes, dx, dz);
      for (const R of bows) this.archers(R, line, foes, dx, dz);
      for (const R of reserve) this.reserve(R, mine, foes);
      for (const R of knights) this.knight(R, foes, mine, dx, dz, minGap);
    }
  }

  closestGap(mine, foes) {
    let best = 1e9;
    for (const A of mine) for (const B of foes) {
      const d = Math.hypot(A.cx - B.cx, A.cz - B.cz);
      if (d < best) best = d;
    }
    return best;
  }

  nearest(R, list, filter) {
    let best = null, bd = 1e9;
    for (const T of list) {
      if (filter && !filter(T)) continue;
      const d = Math.hypot(T.cx - R.cx, T.cz - R.cz);
      if (d < bd) { bd = d; best = T; }
    }
    return [best, bd];
  }

  lineInfantry(R, foes, dx, dz) {
    const sim = this.sim;
    if (R.order === O_ATTACK && R.target && R.target.state === R_FORMED) return;
    // engage whoever is closest, preferring foot; knights coming at us get the spears
    const [T, d] = this.nearest(R, foes, (F) => F.type !== T_CREW || true);
    if (!T) return;
    const agg = this.plan.aggression;
    const P = this.plan;
    if (P.holdX !== undefined && this.time < P.holdTime && !foes.some((F) => F.cx > P.holdX - 2.2)) {
      // hold the far bank: strike only what comes within reach, otherwise keep the line
      if (d < 4.2) { sim.orderAttack(R, T, d < 3); return; }
      if (R.ax > P.holdX + 0.4 && (!R.moving || R.ai.t <= 0)) {
        R.ai.t = 2.5;
        sim.orderMove(R, P.holdX, R.az, -1, 0, false);
      }
      R.ai.t -= 0.5;
      return;
    }
    if (d < 6.5 * agg + 1) {
      sim.orderAttack(R, T, d < 4);
    } else if (!R.moving || R.ai.t <= 0) {
      // march forward in step with the line
      R.ai.t = 2.5;
      const step = 3.2;
      sim.orderMove(R, R.ax + dx * step, R.az + dz * step * 0.6, dx, dz * 0.5, false);
    }
    R.ai.t -= 0.5;
  }

  archers(R, line, foes, dx, dz) {
    const sim = this.sim;
    // run from knights
    const [K, kd] = this.nearest(R, foes, (F) => F.type === T_CAV && F.state === R_FORMED);
    if (K && kd < 5.5) {
      const shield = this.nearest(R, line)[0];
      let tx = R.cx - (K.cx - R.cx) * 0.8, tz = R.cz - (K.cz - R.cz) * 0.8;
      if (shield) { tx = shield.cx - dx * 1.5; tz = shield.cz - dz * 1.5; }
      sim.orderMove(R, clamp(tx, FIELD.minX + 1, FIELD.maxX - 1), clamp(tz, FIELD.minZ + 1, FIELD.maxZ - 1), dx, dz, true);
      return;
    }
    if (R.moving) return;
    const [T, d] = this.nearest(R, foes);
    const range = UNIT[T_ARCH].range;
    if (T && d > range * 0.92) {
      const go = Math.min(3, d - range * 0.8);
      sim.orderMove(R, R.ax + dx * go, R.az + dz * go, dx, dz, false);
    } else if (T && d < 4.5) {
      // too close: step back behind the spears
      sim.orderMove(R, R.ax - dx * 3, R.az - dz * 3, dx, dz, false);
    }
  }

  reserve(R, mine, foes) {
    const sim = this.sim;
    if (R.order === O_ATTACK && R.target && R.target.state === R_FORMED) return;
    // guard the bows and the engine; otherwise plug the weakest part of the line
    for (const F of foes) {
      for (const M of mine) {
        if ((M.type === T_ARCH || M.type === T_CREW) && Math.hypot(F.cx - M.cx, F.cz - M.cz) < 5) {
          sim.orderAttack(R, F, true);
          return;
        }
      }
    }
    const engaged = mine.filter((M) => M.type === T_INF && M.fighting > 4);
    if (engaged.length) {
      engaged.sort((a, b) => a.alive / a.size0 - b.alive / b.size0);
      const weak = engaged[0];
      const [T] = this.nearest(weak, foes);
      if (T) sim.orderAttack(R, T, true);
    }
  }

  knight(R, foes, mine, dx, dz, gap) {
    const sim = this.sim;
    const A = R.ai;
    const lx = -dz, lz = dx; // lateral axis
    if (A.state === 'idle') {
      if (this.time > this.plan.flankDelay || gap < 7) A.state = 'pick';
      else return;
    }
    if (R.morale < 35 && A.state !== 'regroup') {
      A.state = 'regroup';
      sim.orderMove(R, R.cx - dx * 6, clamp(R.cz, FIELD.minZ + 2, FIELD.maxZ - 2), dx, dz, true);
      return;
    }
    if (A.state === 'regroup') {
      if (!R.moving && R.morale > 70) A.state = 'pick';
      return;
    }
    if (A.state === 'pick') {
      // find the weaker flank of the enemy line
      let lo = 1e9, hi = -1e9, loR = null, hiR = null;
      for (const F of foes) {
        const l = F.cx * lx + F.cz * lz;
        if (l < lo) { lo = l; loR = F; }
        if (l > hi) { hi = l; hiR = F; }
      }
      const guard = (F, side) => foes.filter((G) => G !== F && G.type === T_INF && (G.cx * lx + G.cz * lz) * side > (F.cx * lx + F.cz * lz) * side - 4).length;
      const scoreLo = loR ? (loR.type === T_INF ? 2 : 0) + guard(loR, -1) : 9;
      const scoreHi = hiR ? (hiR.type === T_INF ? 2 : 0) + guard(hiR, 1) : 9;
      // knights go round the flank on their own side unless the other is much weaker
      const mySide = (R.cx * lx + R.cz * lz) - (lo + hi) / 2 < 0 ? -1 : 1;
      let side = mySide;
      if (!this.plan.nearFlankOnly && (mySide < 0 ? scoreLo : scoreHi) > (mySide < 0 ? scoreHi : scoreLo) + 2) side = -mySide;
      // keep the swing on the page
      const edge = side < 0 ? lo - 4 : hi + 4;
      const fl = (side < 0 ? loR : hiR) || foes[0];
      let wx = fl.cx + lx * (edge - (fl.cx * lx + fl.cz * lz)) + dx * 2.5;
      let wz = fl.cz + lz * (edge - (fl.cx * lx + fl.cz * lz)) + dz * 2.5;
      // a swing that would leave the page goes round the other flank, unless this commander only
      // ever rides his own side (then he hugs the page edge)
      if (!this.plan.nearFlankOnly && (wz < FIELD.minZ + 0.8 || wz > FIELD.maxZ - 0.8 || wx < FIELD.minX + 0.8 || wx > FIELD.maxX - 0.8)) {
        side = -side;
        const edge2 = side < 0 ? lo - 4 : hi + 4;
        const fl2 = (side < 0 ? loR : hiR) || foes[0];
        wx = fl2.cx + lx * (edge2 - (fl2.cx * lx + fl2.cz * lz)) + dx * 2.5;
        wz = fl2.cz + lz * (edge2 - (fl2.cx * lx + fl2.cz * lz)) + dz * 2.5;
      }
      wx = clamp(wx, FIELD.minX + 0.8, FIELD.maxX - 0.8);
      wz = clamp(wz, FIELD.minZ + 0.8, FIELD.maxZ - 0.8);
      let path;
      const cl = (x, lo2, hi2) => clamp(x, lo2, hi2);
      if (side !== mySide) {
        // the far flank: ride behind our own lines first, never through the fight
        const bx = this.cx - dx * 3.5, bz = this.cz - dz * 3.5;
        const lr = R.cx * lx + R.cz * lz, lw = wx * lx + wz * lz, lb = bx * lx + bz * lz;
        const p1x = cl(bx + lx * (lr - lb), FIELD.minX + 0.8, FIELD.maxX - 0.8), p1z = cl(bz + lz * (lr - lb), FIELD.minZ + 0.8, FIELD.maxZ - 0.8);
        const p2x = cl(bx + lx * (lw - lb), FIELD.minX + 0.8, FIELD.maxX - 0.8), p2z = cl(bz + lz * (lw - lb), FIELD.minZ + 0.8, FIELD.maxZ - 0.8);
        path = [p1x, p1z, p2x, p2z, wx, wz];
      } else {
        // the near flank: a halfway point pushed out toward the edge so the swing bends wide
        const hx = cl((R.cx + wx) / 2 + lx * side * 2.5, FIELD.minX + 0.8, FIELD.maxX - 0.8);
        const hz = cl((R.cz + wz) / 2 + lz * side * 2.5, FIELD.minZ + 0.8, FIELD.maxZ - 0.8);
        path = [hx, hz, wx, wz];
      }
      sim.orderMove(R, wx, wz, dx, dz, true);
      R.path = path; R.pathI = 0;
      A.state = 'swing'; A.t = side !== mySide ? 14 : 9;
      this.flankNotes.push({ t: sim.time, side, path: [R.cx, R.cz, ...path], reg: R.id });
      if (this.onNote) this.onNote('flank', side, R);
      return;
    }
    if (A.state === 'swing') {
      A.t -= 0.5;
      if (R.moving && A.t > 0) return;
      A.state = 'strike';
    }
    if (A.state === 'strike') {
      if (R.order === O_ATTACK && R.target && R.target.state === R_FORMED) return;
      // bows and engines first, then anyone already busy fighting, never fresh spears head on
      let best = null, bs = 1e9;
      for (const F of foes) {
        let s = Math.hypot(F.cx - R.cx, F.cz - R.cz);
        if (F.type === T_ARCH) s -= 6;
        if (F.type === T_CREW) s -= 8;
        if (F.type === T_INF && F.fighting < 5) s += 6;
        if (F.type === T_CAV) s += 2;
        if (s < bs) { bs = s; best = F; }
      }
      if (best) {
        sim.orderAttack(R, best, true);
        A.strikes++;
        if (A.strikes % 3 === 0) A.state = 'pickLater';
      }
      return;
    }
    if (A.state === 'pickLater') {
      if (R.order !== O_ATTACK || !R.target || R.target.state !== R_FORMED) A.state = 'pick';
    }
  }

  // ---- the castle -----------------------------------------------------------------------------
  castle(mine, foes) {
    const sim = this.sim, W = this.world;
    const opens = W.openings(FOE);
    const inside = foes.filter((F) => F.cx > WALL_X0 - 0.3);
    for (const R of mine) {
      if (R.garrison) continue;
      const role = R.ai.role;
      if (R.type === T_CAV) {
        if (this.time < this.plan.flankDelay) continue;
        this.sally(R, foes, mine);
        continue;
      }
      if (R.order === O_ATTACK && R.target && R.target.state === R_FORMED) continue;
      // anyone of theirs inside the walls gets hit
      if (inside.length) {
        const [T, d] = this.nearest(R, inside);
        if (T && (d < 9 || role === 'gate')) { sim.orderAttack(R, T, d < 5); continue; }
      }
      if (role === 'gate' && opens.length) {
        // plug the nearest breach
        let best = opens[0];
        const myZ = R.ai.z ?? 0;
        for (const z of opens) if (Math.abs(z - myZ) < Math.abs(best - myZ)) best = z;
        const tx = WALL_X1 + 1.0 + sim.depth(R) / 2;
        if (Math.hypot(R.ax - tx, R.az - best) > 0.8 && !R.moving) {
          const w = sim.width(R) / 2;
          sim.orderLine(R, tx - 0.6, best - w, tx - 0.6, best + w, -1, 0);
        }
        // and charge whoever comes through
        const [T, d] = this.nearest(R, foes);
        if (T && d < 3.5) sim.orderAttack(R, T, true);
      }
    }
  }

  sally(R, foes, mine) {
    const sim = this.sim;
    const A = R.ai;
    if (A.state === 'idle' || A.state === 'pick') {
      // out through the postern on the side nearer the enemy engines
      const engines = foes.filter((F) => F.type === T_CREW);
      const tgt = engines[0] || foes.find((F) => F.type === T_ARCH) || foes[0];
      if (!tgt) return;
      const side = R.az < 0 ? -1 : 1;
      const pz = side * 8.9;
      const out = [WALL_X1 + 0.8, pz, WALL_X0 - 1.4, pz, clamp(tgt.cx + 1.5, FIELD.minX + 1, WALL_X0 - 1.5), clamp(tgt.cz + side * 2.5, FIELD.minZ + 0.8, FIELD.maxZ - 0.8)];
      sim.orderMove(R, out[4], out[5], -1, 0, true);
      R.path = out; R.pathI = 0;
      A.state = 'swing'; A.t = 14;
      this.flankNotes.push({ t: sim.time, side, path: [R.cx, R.cz, ...out], reg: R.id });
      if (this.onNote) this.onNote('sally', side, R);
      return;
    }
    if (A.state === 'swing') {
      A.t -= 0.5;
      if (R.moving && A.t > 0) return;
      A.state = 'strike';
    }
    if (A.state === 'strike') {
      if (R.order === O_ATTACK && R.target && R.target.state === R_FORMED) return;
      let best = null, bs = 1e9;
      for (const F of foes) {
        if (F.cx > WALL_X0) continue;
        let s = Math.hypot(F.cx - R.cx, F.cz - R.cz);
        if (F.type === T_CREW) s -= 10;
        if (F.type === T_ARCH) s -= 6;
        if (F.type === T_INF && F.fighting < 5) s += 6;
        if (s < bs) { bs = s; best = F; }
      }
      if (best) sim.orderAttack(R, best, true);
    }
  }
}
