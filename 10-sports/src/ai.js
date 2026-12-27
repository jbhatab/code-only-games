// Brains for the opponents and for the built in bot. They only ever write to an Input,
// exactly like the touch and keyboard layer, so the bot plays the real game.
import { V3, clamp, lerp, wrapAngle } from './util.js';
import { RIM, ARC_R, ATHLETES, beyondArc, WIN_SCORE } from './config.js';

const BOT = { reaction: 0.1, gap: 1.15, steal: 0.35, block: 0.8, drive: 0.6, three: 0.45, cross: 0.75, stepback: 0.5, aimErr: 0.022, ankle: 0.3, jumpTiming: 0.025 };
const HIST = 40;

export class Brain {
  constructor(game, idx, key) {
    this.g = game;
    this.idx = idx;
    this.key = key;
    this.p = key === 'bot' ? BOT : (ATHLETES[key].ai || BOT);
    this.hist = [];
    for (let i = 0; i < HIST; i++) this.hist.push({ x: 0, z: 0, vx: 0, vz: 0 });
    this.hh = 0;
    this.decT = 0;
    this.plan = 'idle';
    this.target = new V3();
    this.moveT = 0;
    this.releaseAt = -1;
    this.jumpAt = -1;
    this.stealT = 0;
    this.patience = 0;
    this.lastHolder = null;
    this.wantShoot = false;
  }

  rnd() { return this.g.rng.next(); }

  // what the brain sees of the other athlete, a reaction time ago
  perceived(o, out) {
    const r = this.reaction();
    const back = Math.min(HIST - 1, Math.round(r * 60));
    const h = this.hist[(this.hh - back + HIST * 4) % HIST];
    out.x = h.x + h.vx * r * 0.6; out.z = h.z + h.vz * r * 0.6;
    out.vx = h.vx; out.vz = h.vz;
    return out;
  }

  reaction() {
    let r = this.p.reaction;
    // sharper as they close in on the win
    const g = this.g;
    if (this.key !== 'bot') {
      const myScore = g.score[this.idx];
      r *= 1 - Math.min(0.35, myScore / WIN_SCORE * 0.35);
    }
    return r;
  }

  aimErr() {
    let e = this.p.aimErr;
    if (this.key !== 'bot') {
      const g = this.g;
      e *= 1.15 - Math.min(0.4, g.score[this.idx] / WIN_SCORE * 0.4);
    }
    return e;
  }

  update(dt, inp) {
    const g = this.g;
    const me = g.athletes[this.idx];
    const o = g.other(me);
    const b = g.ball;
    // history of the other athlete
    this.hh = (this.hh + 1) % HIST;
    const H = this.hist[this.hh];
    H.x = o.pos.x; H.z = o.pos.z; H.vx = o.vel.x; H.vz = o.vel.z;
    inp.clearEvents();
    this.decT -= dt;
    if (this.stealT > 0) this.stealT -= dt;

    const live = g.live || g.phase === 'attract';
    if (!live || me.state === 'walk' || me.state === 'check' || me.state === 'celebrate' || me.state === 'sad') {
      inp.mx = 0; inp.mz = 0;
      if (inp.shoot) { inp.shoot = false; inp.shootUp = true; }
      return;
    }
    if (!g.live) { inp.mx = 0; inp.mz = 0; return; }

    // finishing a jump shot: let go at the top
    if (me.state === 'shoot' && me.shot && !me.shot.released) {
      inp.mx = 0; inp.mz = 0;
      if (me.shot.takeoff >= 0) {
        if (this.releaseAt < 0) this.releaseAt = me.shot.apex + this.g.rng.gauss() * this.aimErr();
        if (me.shot.t >= this.releaseAt) { inp.shoot = false; inp.shootUp = true; this.releaseAt = -1; }
        else inp.shoot = true;
      } else inp.shoot = true;
      return;
    }
    this.releaseAt = -1;
    if (inp.shoot && me.state !== 'shoot') { inp.shoot = false; inp.shootUp = true; }

    if (b.holder === me) this.offense(dt, inp, me, o, b);
    else if (b.holder === o) this.defense(dt, inp, me, o, b);
    else this.loose(dt, inp, me, o, b);
  }

  moveTo(inp, me, x, z, throttle = 1, stopR = 0.15) {
    const dx = x - me.pos.x, dz = z - me.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < stopR) { inp.mx = 0; inp.mz = 0; return d; }
    const s = Math.min(1, d / 0.6) * throttle;
    inp.mx = dx / d * s; inp.mz = dz / d * s;
    return d;
  }

  press(inp) { inp.shoot = true; inp.shootDown = true; }

  offense(dt, inp, me, o, b) {
    const g = this.g, p = this.p;
    const dRim = Math.hypot(me.pos.x - RIM.x, me.pos.z - RIM.z);
    const od = Math.hypot(o.pos.x - me.pos.x, o.pos.z - me.pos.z);
    // is the defender between me and the rim?
    const tx = RIM.x - me.pos.x, tz = RIM.z - me.pos.z;
    const tl = Math.hypot(tx, tz) || 1;
    const ox = o.pos.x - me.pos.x, oz = o.pos.z - me.pos.z;
    const along = (ox * tx + oz * tz) / tl;
    const side = (ox * tz - oz * tx) / tl;
    const inFront = along > -0.2 && along < dRim && Math.abs(side) < 0.9;
    const beaten = o.state === 'fall' || (along < 0.2) || o.offBalance > 0;
    const open = od > 1.9 || beaten || (o.air && o.vy < 0);
    const clock = g.shotClock;
    if (me.state !== 'move' && me.state !== 'cross' && me.state !== 'burst') { inp.mx = 0; inp.mz = 0; if (me.state === 'stepback' && this.wantShoot) { this.press(inp); this.wantShoot = false; } return; }

    // must clear a defensive board or a steal
    if (g.needClear) {
      const ang = Math.atan2(me.pos.x - RIM.x, Math.max(1.5, me.pos.z - RIM.z));
      this.moveTo(inp, me, Math.sin(ang) * (ARC_R + 0.9), RIM.z + Math.cos(ang) * (ARC_R + 0.9), 1, 0.1);
      return;
    }

    // finish at the rim
    const bully = me.def.mass > 1.2;
    if (dRim < (bully ? 2.9 : 2.4) && (open || !inFront || dRim < 1.4 || bully)) { this.press(inp); return; }
    const two = beyondArc(me.pos.x, me.pos.z);
    // take open shots in range
    const likesHere = two ? p.three > 0.3 : (dRim < 5.2);
    if (open && likesHere && dRim > 2.6 && dRim < 7.6 && this.decT <= 0) {
      if (this.rnd() < (two ? 0.45 + p.three * 0.5 : 0.7)) { this.press(inp); return; }
      this.decT = 0.25;
    }
    if (clock < 2.2) { this.press(inp); return; }

    if (this.decT <= 0) {
      this.decT = 0.18 + this.rnd() * 0.2;
      // moves when the defender is close and in the way
      if (od < 1.7 && inFront && me.cooldown <= 0) {
        const ov = o.vel.x * Math.cos(me.facing) - o.vel.z * Math.sin(me.facing);
        const r = this.rnd();
        if (r < p.cross * 0.55) {
          // go away from the way the defender is leaning or moving
          const dir = Math.abs(ov) > 0.6 ? -Math.sign(ov) : (side > 0 ? -1 : 1);
          // body local +x is world (cos f, -sin f); pick the world x sign of that
          const wx = dir * Math.cos(me.facing);
          inp.cross = wx >= 0 ? 1 : -1;
          this.plan = 'attack';
          this.moveT = 0.6;
          this.target.set(me.pos.x + Math.cos(me.facing) * dir * 2.5, 0, me.pos.z - Math.sin(me.facing) * dir * 2.5);
          return;
        }
        if (r < p.cross * 0.55 + p.stepback * 0.3 && dRim < ARC_R + 0.6) {
          inp.stepback = true;
          this.wantShoot = this.rnd() < 0.8;
          return;
        }
      }
      // pick where to go
      const r = this.rnd();
      if (r < p.drive * 0.6 || (od > 2.4 && dRim < 5)) {
        this.plan = 'drive';
        const off = side > 0 ? -1 : 1;
        this.target.set(RIM.x + off * 0.6, 0, RIM.z + 0.9);
        if (this.rnd() < 0.4 && p.cross > 0.5) inp.burst = true;
      } else if (r < p.drive * 0.6 + p.three * 0.5) {
        this.plan = 'spot';
        const a = (this.rnd() - 0.5) * 2.2;
        const rr = (p.three > 0.3 ? ARC_R + 0.5 : ARC_R - 1.2);
        this.target.set(Math.sin(a) * rr, 0, RIM.z + Math.max(1, Math.cos(a) * rr));
      } else {
        this.plan = 'jab';
        this.target.set(clamp(me.pos.x + (this.rnd() - 0.5) * 3, -5, 5), 0, clamp(me.pos.z + (this.rnd() - 0.3) * 2, 2.5, 8.5));
      }
    }
    // the drive bends around the defender
    let tx2 = this.target.x, tz2 = this.target.z;
    // big bodies go through the defender, everyone else bends around
    if (inFront && od < 1.6 && this.plan === 'drive' && me.def.mass < 1.2) {
      const s = side > 0 ? -1 : 1;
      tx2 = me.pos.x + (tz / tl) * s * 1.5 + tx / tl * 0.5;
      tz2 = me.pos.z - (tx / tl) * s * 1.5 + tz / tl * 0.5;
    }
    this.moveTo(inp, me, tx2, tz2, this.plan === 'jab' ? 0.55 : 1, 0.3);
    // burst past a beaten defender
    if (beaten && dRim < 6.5 && me.cooldown <= 0 && this.rnd() < 0.08) inp.burst = true;
  }

  defense(dt, inp, me, o, b) {
    const g = this.g, p = this.p;
    const per = this.perceived(o, _per);
    const dRim = Math.hypot(per.x - RIM.x, per.z - RIM.z);
    // stand between the ball and the rim
    let gap = p.gap;
    if (dRim < ARC_R + 1.5) gap *= 0.85;
    if (dRim < 3) gap *= 0.7;
    const tx = RIM.x - per.x, tz = RIM.z - per.z;
    const tl = Math.hypot(tx, tz) || 1;
    const sx = per.x + tx / tl * gap, sz = per.z + tz / tl * gap;
    if (me.state === 'move') this.moveTo(inp, me, sx, sz, 1, 0.08);
    else { inp.mx = 0; inp.mz = 0; }
    const od = Math.hypot(o.pos.x - me.pos.x, o.pos.z - me.pos.z);
    // contest shots: jump with the shooter
    const shooting = (o.state === 'shoot' || o.state === 'layup' || o.state === 'dunk') && o.shot && !o.shot.released;
    if (shooting && !me.air && me.state === 'move') {
      const near = o.state === 'shoot' ? od < 2.3 : od < 2.6;
      if (near) {
        if (this.jumpAt < 0) {
          const base = o.shot.takeoff >= 0 ? o.shot.takeoff : (o.state === 'shoot' ? 0.2 : 0.18);
          const lead = o.state === 'dunk' ? 0.05 : (o.state === 'layup' ? 0.02 : -0.02);
          this.jumpAt = base + lead + this.reaction() * 0.4 + this.g.rng.gauss() * p.jumpTiming;
          this.willBlock = this.rnd() < 0.35 + p.block * 0.6;
        }
        if (o.shot.t >= this.jumpAt && this.willBlock) { this.press(inp); this.jumpAt = -1; }
      }
    } else this.jumpAt = -1;
    // reach for the ball
    if (!shooting && od < 1.25 && me.state === 'move' && me.cooldown <= 0 && this.stealT <= 0) {
      this.stealT = 0.35;
      if (this.rnd() < p.steal * 0.22) inp.steal = true;
    }
  }

  loose(dt, inp, me, o, b) {
    const g = this.g;
    // chase where the ball will be
    let x = b.pos.x + b.vel.x * 0.25, z = b.pos.z + b.vel.z * 0.25;
    if (b.shooter && b.pos.y > 2.0) {
      // a shot in the air: box out between the rim and the other athlete
      const ox = o.pos.x - RIM.x, oz = o.pos.z - RIM.z;
      const ol = Math.hypot(ox, oz) || 1;
      x = RIM.x + ox / ol * Math.min(1.6, ol * 0.6);
      z = RIM.z + Math.max(0.5, oz / ol * Math.min(1.6, ol * 0.6));
    }
    if (me.state === 'move') this.moveTo(inp, me, x, z, 1, 0.05);
    // jump for a high ball within reach
    const hd = Math.hypot(b.pos.x - me.pos.x, b.pos.z - me.pos.z);
    if (!me.air && me.state === 'move' && hd < 1.0 && b.pos.y > me.rig.reach - 0.1 && b.pos.y < me.rig.reach + 0.9 && b.vel.y < 1 && me.cooldown <= 0 && !(b.shooter && b.flightT < 0.6)) this.press(inp);
  }
}
const _per = { x: 0, z: 0, vx: 0, vz: 0 };
