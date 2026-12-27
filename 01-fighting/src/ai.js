// The brain used by the computer opponent and by the demo bot. It only presses the same
// inputs a person can press (move, guard, light, heavy, special, throw, dash) and sees the
// enemy through a reaction delay. The computer also keeps a model of the human's habits and
// changes its plan to beat them, and says so when it has read one.

import { Rng, clamp } from './util.js';

export const LEVELS = [
  { react: 24, parry: 0.06, guard: 0.32, combo: 0.4, aggr: 0.42, tech: 0.08, punish: 0.35, insight: 0.2 },
  { react: 17, parry: 0.18, guard: 0.5, combo: 0.62, aggr: 0.52, tech: 0.22, punish: 0.6, insight: 0.45 },
  { react: 13, parry: 0.28, guard: 0.58, combo: 0.75, aggr: 0.58, tech: 0.32, punish: 0.75, insight: 0.65 },
];
export const LEVEL_FORM2 = { react: 11, parry: 0.36, guard: 0.6, combo: 0.85, aggr: 0.7, tech: 0.4, punish: 0.85, insight: 0.85 };
export const LEVEL_BOT = { react: 10, parry: 0.42, guard: 0.62, combo: 0.88, aggr: 0.6, tech: 0.45, punish: 0.9, insight: 0.5 };

const READS = {
  guard: 'your guard',
  parry: 'your parry',
  rush: 'your rush',
  mash: 'your rhythm',
  heavy: 'your big swing',
  throw: 'your grab',
};

// What one side has learned about the other. Lives across the whole ladder so it gets smarter.
export class HabitModel {
  constructor() {
    this.m = { guard: 0.3, parry: 0, rush: 0, mash: 0.2, heavy: 0.15, throw: 0.05 };
    this.n = { guard: 0, parry: 0, rush: 0, mash: 0, heavy: 0, throw: 0 };
    this.read = {}; // which habits have been called out
    this.exposure = 0;
  }
  feed(k, v, a = 0.18) { this.m[k] += (v - this.m[k]) * a; this.n[k]++; this.exposure += 0.01; }
}

export class Brain {
  constructor(level, opts = {}) {
    this.L = { ...level };
    this.rng = new Rng(opts.seed || 99);
    this.learn = !!opts.learn;
    this.habits = opts.habits || new HabitModel();
    this.out = { mx: 0, guard: false, light: false, heavy: false, special: false, throw: false, dash: 0 };
    this.plan = 'wait'; this.planT = 0;
    this.reactTo = -1; this.def = null; this.defT = 0;
    this.chain = null; this.chainMove = null;
    this.evIndex = 0;
    this.lastTick = -1;
    this.techRoll = null;
    this.insight = this.L.insight;
    this.waitGuard = false;
    this.parryHold = 0;
    this.baitPhase = 0;
  }

  setLevel(level) { this.L = { ...level }; this.insight = Math.max(this.insight, level.insight); }

  // read the match events since last time, to learn the opponent's habits
  observe(m, me, opp) {
    if (!this.learn) return;
    const H = this.habits;
    const evs = m.events;
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.tick <= this.lastTick) continue;
      if (e.type === 'start' && e.who === opp) {
        const d = Math.abs(opp.x - me.x);
        const k = e.move.kind;
        H.feed('heavy', k === 'heavy' ? 1 : 0, 0.12);
        H.feed('throw', k === 'throw' ? 1 : 0, 0.12);
        if (d < 1.9) H.feed('mash', k === 'light' ? 1 : 0, 0.12);
      } else if (e.type === 'dash' && e.who === opp) {
        H.feed('rush', e.dir > 0 ? 1 : 0, 0.2);
      } else if (e.type === 'block' && e.by === me) {
        H.feed('guard', 1); H.feed('parry', 0, 0.12);
      } else if (e.type === 'parry' && e.who === opp) {
        H.feed('guard', 1); H.feed('parry', 1, 0.3);
      } else if (e.type === 'hit' && e.by === me) {
        H.feed('guard', 0); H.feed('parry', 0, 0.12);
      }
    }
    if (evs.length) this.lastTick = evs[evs.length - 1].tick;
    // walking straight in from mid range also counts as rushing
    const d = Math.abs(opp.x - me.x);
    if (opp.state === 'walk' && d > 1.7 && d < 3.2 && (m.tick % 20) === 0) H.feed('rush', 0.7, 0.05);
    if (opp.state === 'idle' && d > 1.7 && d < 3.2 && (m.tick % 20) === 0) H.feed('rush', 0, 0.05);
    // say it out loud once a habit is clearly read
    if (this.insight > 0.3 && m.canFight) {
      const checks = [
        ['parry', H.m.parry > 0.28 && H.n.parry >= 4],
        ['guard', H.m.guard > 0.62 && H.n.guard >= 6],
        ['rush', H.m.rush > 0.45 && H.n.rush >= 4],
        ['heavy', H.m.heavy > 0.38 && H.n.heavy >= 6],
        ['mash', H.m.mash > 0.6 && H.n.mash >= 8],
        ['throw', H.m.throw > 0.25 && H.n.throw >= 5],
      ];
      for (const [k, ok] of checks) {
        if (ok && !H.read[k]) { H.read[k] = true; m.emit('read', { who: me, what: READS[k], key: k }); break; }
      }
    }
  }

  // how strongly the brain plays against a read habit (0..1)
  adapt(k) {
    if (!this.learn) return 0;
    const H = this.habits;
    const base = k === 'guard' ? 0.45 : k === 'mash' ? 0.35 : 0.0;
    return clamp((H.m[k] - base) * 2, 0, 1) * this.insight * (H.read[k] ? 1.25 : 0.7);
  }

  press(k) { this.out[k] = true; }

  think(m, me, opp) {
    const o = this.out;
    o.light = o.heavy = o.special = o.throw = false; o.dash = 0;
    this.observe(m, me, opp);
    const L = this.L, R = this.rng;
    if (!m.canFight) { o.mx = 0; o.guard = false; this.plan = 'wait'; this.planT = 0; return o; }
    this.insight = Math.min(1, this.insight + 0.00004);
    const dist = Math.abs(opp.x - me.x);
    const fwdSign = me.f;
    const reachL = me.def.moves.l1.reach[1] * me.reachMul;
    const reachH = me.def.moves.h.reach[1] * me.reachMul;
    const oppReach = opp.def.moves.l1.reach[1] * opp.reachMul;
    const setMove = (fwd, guard) => { o.mx = fwd * fwdSign; o.guard = !!guard; };

    // being thrown: answer with a throw (tech) if fast enough
    if (me.state === 'thrown') {
      if (this.techRoll === null) this.techRoll = R.chance(L.tech) ? 3 + R.int(0, 7) : -1;
      if (this.techRoll >= 0 && me.t >= this.techRoll) o.throw = true;
      setMove(0, false);
      return o;
    }
    this.techRoll = null;

    // my own attack: decide whether to continue the chain
    if (me.state === 'attack' || me.state === 'throw') {
      setMove(0, false);
      if (me.state === 'attack' && me.contact && me.move) {
        if (this.chainMove !== me.move) {
          this.chainMove = me.move;
          const onHit = opp.state === 'hit' || opp.state === 'fall';
          const c = me.move.chain || {};
          this.chain = null;
          if (onHit && R.chance(L.combo)) {
            if (c.special && me.meter >= 50 && R.chance(0.45)) this.chain = 'special';
            else if (c.light && R.chance(0.7)) this.chain = 'light';
            else if (c.heavy) this.chain = 'heavy';
            else if (c.special && me.meter >= 50) this.chain = 'special';
          } else if (!onHit) {
            // blocked: sometimes keep pressing, the brain that has read a guard throws instead
            if (c.light && R.chance(0.3)) this.chain = 'light';
          }
          this.chainAt = me.move.startup + 1 + R.int(0, 4);
        }
        if (this.chain && me.moveT >= this.chainAt) { this.press(this.chain); this.chain = null; }
      }
      return o;
    }
    this.chainMove = null;

    // knocked down or stunned: nothing to do but prepare
    if (me.state === 'hit' || me.state === 'stagger' || me.state === 'fall' || me.state === 'down' || me.state === 'ko') {
      setMove(0, false);
      // ready to guard on wake up
      if (me.state === 'down' || me.state === 'stagger' || me.state === 'hit') this.def = null;
      return o;
    }
    if (me.state === 'getup') {
      const pg = R.chance(0.5);
      setMove(0, me.t > 12 && pg);
      return o;
    }

    // waves coming at me
    for (const w of m.waves) {
      if (w.owner === me) continue;
      const d = (w.x - me.x) * -w.dir;
      if (d > 0 && d < 2.0) {
        if (me.def.moves.s.air && me.meter >= 50 && d > 1.0 && R.chance(0.3)) { this.press('special'); return o; }
        const t = d / (w.speed / 60);
        if (t < 7 && R.chance(L.parry * 1.6)) { setMove(0, true); return o; }
        setMove(0, true);
        return o;
      }
    }

    // opponent attacking: defend after the reaction delay
    if (opp.state === 'attack' && opp.move) {
      const mv = opp.move;
      const T0 = m.tick - opp.moveT;
      if (this.reactTo !== T0) { this.reactTo = T0; this.def = null; }
      const seen = opp.moveT >= L.react * (0.85 + R.next() * 0.3);
      const left = mv.startup - opp.moveT;
      const threat = dist < mv.reach[1] * opp.reachMul + opp.def.half + 0.6 || mv.passThrough || mv.air;
      if (seen && !this.def && threat) {
        let pParry = L.parry + this.adapt('heavy') * (mv.kind === 'heavy' ? 0.35 : 0) + this.adapt('mash') * (mv.kind === 'light' ? 0.2 : 0);
        if (mv.kind === 'throw') pParry = 0;
        const myFast = me.def.moves.l1.startup;
        const r = R.next();
        if (left > 2 && r < pParry) this.def = 'parry';
        else if (left > myFast + 1 && dist < reachL + 0.2 && R.chance(0.35 * L.punish)) this.def = 'counter';
        else if (R.chance(L.guard + 0.2)) this.def = 'guard';
        else if (left > 6 && R.chance(0.3)) this.def = 'back';
        else this.def = 'none';
        if (mv.kind === 'throw') this.def = R.chance(0.5) ? 'counter' : 'none';
      }
      if (this.def === 'parry') {
        // let go of guard, then press it a few frames before the blade arrives
        const pressAt = 3 + (this.rng.next() < 0.5 ? 1 : 2);
        if (left > pressAt) { setMove(0, false); return o; }
        setMove(0, true);
        return o;
      }
      if (this.def === 'guard') { setMove(dist < 1.2 ? 0 : -0.5, true); return o; }
      if (this.def === 'back') { o.dash = -fwdSign; this.def = 'guard'; setMove(-1, true); return o; }
      if (this.def === 'counter') {
        if (mv.kind === 'throw') this.press('light');
        else this.press(dist < reachL ? 'light' : 'heavy');
        this.def = 'done';
        return o;
      }
      // not seen yet: keep the current plan running below
    } else {
      this.reactTo = -1; this.def = null;
    }

    // opponent open: punish
    const oppRecovering = opp.state === 'attack' && opp.move && opp.moveT > opp.move.startup + opp.move.active && opp.moveT < opp.move.total - 4;
    if ((opp.state === 'stagger' || oppRecovering || opp.state === 'tech') && dist < reachH + 0.1) {
      if (this.punishFor !== opp.t + opp.state && R.chance(L.punish)) {
        this.punishFor = opp.t + opp.state;
        if (opp.state === 'stagger') this.press(dist < reachL ? (R.chance(0.6) ? 'heavy' : 'light') : 'heavy');
        else this.press(dist < reachL ? 'light' : 'heavy');
        setMove(0, false);
        return o;
      }
    }

    // opponent waking up: stand at a good distance and meet them
    if (opp.state === 'down' || opp.state === 'getup') {
      const want = reachL - 0.25;
      if (dist > want + 0.2) setMove(1, false);
      else if (dist < want - 0.3) setMove(-1, true);
      else setMove(0, true);
      if (opp.state === 'getup' && opp.t >= 19 && dist < reachL && R.chance(0.35 * L.aggr)) {
        this.press(R.chance(0.3 + this.adapt('guard') * 0.5) && dist < 1.0 ? 'throw' : 'light');
      }
      return o;
    }

    // neutral game
    this.planT--;
    if (this.planT <= 0) this.choosePlan(m, me, opp, dist, reachL, reachH, oppReach);
    switch (this.plan) {
      case 'walkIn': setMove(1, false); if (dist < reachL * 0.75) this.planT = 0; break;
      case 'walkOut': setMove(-1, true); break;
      case 'wait': setMove(0, this.waitGuard); break;
      case 'dashIn': o.dash = fwdSign; setMove(0, false); this.plan = 'wait'; this.waitGuard = false; break;
      case 'poke':
        if (dist <= reachL + 0.05) { this.press('light'); this.plan = 'wait'; this.planT = 4; }
        else setMove(1, false);
        break;
      case 'heavy':
        if (dist <= reachH) { this.press('heavy'); this.plan = 'wait'; this.planT = 6; }
        else setMove(1, false);
        break;
      case 'special': this.press('special'); this.plan = 'wait'; this.planT = 8; break;
      case 'throw':
        if (dist < me.def.moves.throw.reach[1] + me.def.half * 0.2) { this.press('throw'); this.plan = 'wait'; this.planT = 8; }
        else setMove(1, false);
        break;
      case 'bait':
        // step into their range, then out again to draw a whiff
        if (this.baitPhase === 0) { setMove(1, false); if (dist < oppReach + 0.15) this.baitPhase = 1; }
        else setMove(-1, true);
        break;
      case 'delay':
        // stand still just in range and wait out a parry
        setMove(0, false);
        if (this.planT === 1) { this.plan = R.chance(0.5) ? 'throw' : 'poke'; this.planT = 30; }
        break;
      default: setMove(0, false);
    }
    return o;
  }

  choosePlan(m, me, opp, dist, reachL, reachH, oppReach) {
    const R = this.rng, L = this.L;
    const s = me.def.moves.s;
    const meter = me.meter >= (s.cost || 50);
    const w = {};
    const aggr = L.aggr;
    const aGuard = this.adapt('guard'), aParry = this.adapt('parry'), aRush = this.adapt('rush'), aMash = this.adapt('mash');
    if (dist > reachH + 0.5) {
      w.walkIn = 1.2 * aggr + 0.3;
      w.dashIn = dist > 2.6 ? 0.45 * aggr : 0.05;
      w.wait = 0.55 - aggr * 0.3 + aRush * 0.8;
      if (meter) {
        if (s.passThrough && dist < 3.3 && dist > 1.6) w.special = 0.5;
        if (s.wave && dist > 2.2) w.special = 0.6;
        if (s.lash && dist < s.reach[1] * me.reachMul + 0.2) w.special = 0.65;
        if (s.air && dist < 3.0 && dist > 1.8) w.special = 0.35;
      }
    } else if (dist > reachL) {
      w.walkIn = 0.6 * aggr;
      w.heavy = 0.35 * aggr + aRush * 0.6;
      w.bait = 0.25 + aParry * 0.5;
      w.wait = 0.4 + aRush * 0.5;
      w.walkOut = 0.18;
      w.poke = 0.3 * aggr;
      if (meter && (s.passThrough || s.lash || s.air)) w.special = 0.35;
    } else {
      w.poke = 0.9 * aggr * (1 - aParry * 0.6);
      w.heavy = 0.32 * aggr * (1 - aParry * 0.7);
      w.throw = (dist < 1.25 ? 0.25 : 0.08) + aGuard * 1.4 + aParry * 0.7;
      w.walkOut = 0.25 + aMash * 0.4;
      w.wait = 0.25 + aMash * 0.8;
      w.delay = aParry * 0.9;
      if (meter && (s.wave || s.lash)) w.special = 0.25;
      if (meter && s.passThrough) w.special = 0.2;
    }
    let tot = 0;
    for (const k in w) tot += w[k];
    let r = R.next() * tot;
    let pick = 'wait';
    for (const k in w) { r -= w[k]; if (r <= 0) { pick = k; break; } }
    this.plan = pick;
    this.baitPhase = 0;
    this.waitGuard = R.chance(L.guard * 0.8 + aMash * 0.3);
    this.planT = pick === 'wait' ? R.int(8, 22) : pick === 'walkIn' ? R.int(10, 26) : pick === 'walkOut' ? R.int(8, 18) : pick === 'bait' ? R.int(24, 36) : pick === 'delay' ? R.int(16, 26) : R.int(14, 30);
  }
}
