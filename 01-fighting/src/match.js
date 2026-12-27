// One duel: two fighters, rounds, contact rules (hit, block, parry, armor, clash, throw, tech),
// projectiles, hit pause, the rival's second form and the finishing stroke.

import { Fighter } from './fighter.js';
import { FIGHTERS } from './data.js';
import { Rng, clamp } from './util.js';

export const ROUND_TIME = 45;
const WALL = 6.6;
const MAX_SEP = 5.0;

export class Match {
  constructor(opts) {
    this.dt = 1 / 60;
    this.tick = 0;
    this.events = [];
    this.rng = new Rng(opts.seed || 7);
    this.fight = opts.fight || 0;
    this.stage = opts.stage || 0;
    this.f = [new Fighter(opts.p1, 0), new Fighter(opts.p2, 1)];
    this.rival = opts.p2 === 'hollow';
    this.rounds = [0, 0];
    this.round = 0;
    this.waves = [];
    this.hitstop = 0;
    this.phase = 'intro';
    this.pt = 0; // frames in phase
    this.timer = ROUND_TIME * 60;
    this.winner = -1;
    this.wind = 0;
    this.slow = 0;
    this.finish = null;
    this.transform = null;
    this.stats = { hits: [0, 0], parries: [0, 0], counters: [0, 0], throws: [0, 0], blocks: [0, 0], dmg: [0, 0], clashes: 0 };
    this.startRound();
  }

  emit(type, data = {}) {
    data.type = type; data.tick = this.tick;
    if (this.events.length > 300) this.events.shift();
    this.events.push(data);
  }

  get canFight() { return this.phase === 'fight'; }

  startRound() {
    const [a, b] = this.f;
    a.resetRound(-1.35, 1);
    b.resetRound(1.35, -1);
    if (b.form === 2) { b.hp = b.maxHp; }
    this.waves.length = 0;
    this.phase = 'intro'; this.pt = 0;
    this.timer = ROUND_TIME * 60;
    this.hitstop = 0;
    this.emit('roundIntro', { round: this.round, final: this.rounds[0] === 1 && this.rounds[1] === 1 });
  }

  // inputs: [input frame for fighter 0, input frame for fighter 1]
  update(inputs) {
    this.tick++;
    this.pt++;
    const [a, b] = this.f;
    this.wind = Math.sin(this.tick * 0.004) * 0.6;

    if (this.phase === 'finish') { this.updateFinish(); return; }
    if (this.phase === 'transform') { this.updateTransform(inputs); return; }

    if (this.phase === 'intro') {
      if (this.pt === 75) { this.phase = 'fight'; this.pt = 0; this.emit('begin', {}); }
    } else if (this.phase === 'fight') {
      if (this.hitstop <= 0) {
        this.timer--;
        if (this.timer <= 0) { this.timeOut(); }
      }
    } else if (this.phase === 'ko') {
      if (this.pt > 110) { this.phase = 'roundEnd'; this.pt = 0; }
    } else if (this.phase === 'roundEnd') {
      if (this.pt > 50) { this.round++; this.startRound(); }
      return this.updateBodies(true);
    }

    // slow motion right after a knockout
    if (this.phase === 'ko' && this.pt < 50 && (this.tick & 1)) { this.updateBodies(true); return; }

    if (this.hitstop > 0) {
      this.hitstop--;
      // still read inputs so presses during the pause are buffered
      a.readInput(this, inputs[0]); b.readInput(this, inputs[1]);
      this.updateBodies(true);
      return;
    }

    a.readInput(this, inputs[0]);
    b.readInput(this, inputs[1]);
    a.tick(this, b);
    b.tick(this, a);
    for (const p of this.f) if (p.neutral && p.combo) p.combo = 0;
    this.updateWaves();
    this.resolveStrikes();
    this.separate();
    this.updateFacing();
    this.checkKO();
    this.updateBodies(false);
  }

  updateBodies(freeze) {
    const [a, b] = this.f;
    a.updateBody(this, b, freeze);
    b.updateBody(this, a, freeze);
    for (const p of this.f) if (p.body.stepEvents) this.emit('step', { who: p, n: p.body.stepEvents });
  }

  // ---------------------------------------------------------------- contact
  inReach(a, b, mv) {
    const dx = (b.x - a.x) * a.f;
    const hb = b.def.half;
    const r0 = mv.reach[0], r1 = mv.reach[1] * a.reachMul;
    if (b.y > 0.55 && !mv.big) return false;
    return dx + hb >= r0 && dx - hb <= r1;
  }

  hittable(b) {
    if (b.invuln > 0) return false;
    const s = b.state;
    return !(s === 'down' || s === 'getup' || s === 'ko' || s === 'thrown' || s === 'fall' || s === 'transform' || s === 'win');
  }

  canStrike(a) {
    if (!a.activeNow) return false;
    const mv = a.move;
    const n = mv.hits || 1;
    if (a.hits >= n) return false;
    if (n > 1) {
      const into = a.moveT - mv.startup;
      return into >= a.hits * (mv.hitEvery || 4);
    }
    return true;
  }

  resolveStrikes() {
    const [a, b] = this.f;
    const ha = this.canStrike(a) && this.hittable(b) && this.inReach(a, b, a.move);
    const hb = this.canStrike(b) && this.hittable(a) && this.inReach(b, a, b.move);
    if (ha && hb) {
      // both blades meet: clash
      if (Math.abs(a.moveT - a.move.startup) < 3 && Math.abs(b.moveT - b.move.startup) < 3 && !a.move.wave && !b.move.wave) {
        this.clash(a, b);
        return;
      }
    }
    if (ha) this.contact(a, b, a.move, null);
    if (hb) this.contact(b, a, b.move, null);
  }

  clash(a, b) {
    a.contact = b.contact = true;
    a.hits++; b.hits++;
    for (const p of [a, b]) {
      p.state = 'stagger'; p.stun = 16; p.move = null; p.vx = -p.f * 3.2;
      p.body.impulse(1, 0.5, 0);
    }
    this.hitstop = 10;
    this.stats.clashes++;
    const x = (a.body.J.wTip.x + b.body.J.wTip.x) * 0.5, y = (a.body.J.wTip.y + b.body.J.wTip.y) * 0.5;
    this.emit('clash', { x, y });
  }

  facingOk(def, att) {
    return (att.x - def.x) * def.f > -0.25;
  }

  contactPoint(a, b) {
    const J = b.body.J;
    const tip = a.body.J.wTip;
    const x = clamp(tip.x, Math.min(J.pelvis.x, J.neck.x) - 0.2, Math.max(J.pelvis.x, J.neck.x) + 0.2);
    const y = clamp(tip.y, J.pelvis.y - 0.1, J.headC.y);
    return { x: (x + J.mid.x) * 0.5, y: (y + J.mid.y) * 0.5 };
  }

  contact(a, b, mv, wave) {
    if (!wave) { a.contact = true; a.hits++; }
    const dir = Math.sign(b.x - (wave ? wave.x - wave.dir : a.x)) || -b.f;
    const cp = wave ? { x: b.x - dir * 0.2, y: 0.35 } : this.contactPoint(a, b);
    // parry
    if (b.canParry(this) && this.facingOk(b, wave ? { x: wave.x } : a) && b.y < 0.1) {
      this.parry(a, b, mv, wave, cp, dir);
      return;
    }
    // armor
    if (b.state === 'attack' && b.move.armor && b.moveT >= b.move.armor[0] && b.moveT <= b.move.armor[1] && !b.armorUsed) {
      b.armorUsed = true;
      const dmg = Math.round(mv.dmg * 0.6 * (a.dmgMul || 1));
      b.hp = Math.max(1, b.hp - dmg);
      this.stats.dmg[a.side] += dmg;
      this.hitstop = 8;
      b.body.impulse(dir * b.f, 0.25, 0);
      this.emit('armor', { who: b, by: a, x: cp.x, y: cp.y, dir, dmg });
      if (wave) wave.dead = true;
      return;
    }
    // guard
    const canGuard = (b.state === 'guard' || b.state === 'block' || (b.neutral && b.guardIn) || b.state === 'parry') && this.facingOk(b, wave ? { x: wave.x } : a) && b.y < 0.1;
    if (canGuard) {
      const chip = Math.round(mv.dmg * 0.1);
      b.hp = Math.max(1, b.hp - chip);
      b.state = 'block'; b.stun = mv.blockstun; b.t = 0;
      const push = mv.push * 3.6;
      b.vx = dir * push;
      if (Math.abs(b.x) > WALL - 0.3 && !wave) a.vx = -dir * push * 0.8, a.x -= dir * 0.08;
      a.meter = Math.min(100, a.meter + 4); b.meter = Math.min(100, b.meter + 7);
      this.hitstop = mv.big ? 9 : 6;
      b.body.impulse(dir * b.f, 0.18, 0);
      this.stats.blocks[b.side]++;
      this.emit('block', { who: b, by: a, x: cp.x, y: cp.y, dir, big: !!mv.big });
      if (wave) wave.dead = true;
      return;
    }
    // hit
    const counter = b.state === 'stagger' || b.inStartup;
    const scale = Math.max(0.45, 1 - 0.11 * b.combo);
    const dmg = Math.round(mv.dmg * scale * (counter ? 1.45 : 1) * (a.dmgMul || 1));
    b.hp -= dmg;
    b.combo++;
    this.stats.hits[a.side]++;
    this.stats.dmg[a.side] += dmg;
    if (counter) this.stats.counters[a.side]++;
    a.meter = Math.min(100, a.meter + 8); b.meter = Math.min(100, b.meter + 5);
    const kd = mv.kd || b.hp <= 0 || (counter && mv.kind === 'heavy');
    b.move = null;
    if (kd) {
      b.state = 'fall'; b.t = 0; b.vy = mv.kind === 'light' ? 2.6 : 3.6; b.vx = dir * (2.2 + mv.push * 2); b.y = Math.max(b.y, 0.01);
    } else {
      b.state = 'hit'; b.t = 0; b.stun = mv.hitstun + (counter ? 10 : 0);
      b.vx = dir * mv.push * 4.2;
      if (Math.abs(b.x) > WALL - 0.3 && !wave) a.vx = -dir * mv.push * 3;
    }
    b.flash = 6;
    if (counter) b.redFlash = 16;
    this.hitstop = counter ? 14 : mv.kind === 'heavy' || mv.kind === 'special' ? 11 : 6;
    b.body.impulse(dir * b.f, mv.kind === 'light' ? 0.35 : 0.7, 0.3);
    this.emit('hit', { who: b, by: a, x: cp.x, y: cp.y, dir, dmg, counter, kind: mv.kind, big: !!mv.big, kd, move: mv });
    if (wave) wave.dead = true;
  }

  parry(a, b, mv, wave, cp, dir) {
    b.state = 'parry'; b.t = 0; b.parryUntil = -1; b.vx = 0;
    b.meter = Math.min(100, b.meter + 30);
    this.stats.parries[b.side]++;
    if (!wave) {
      a.state = 'stagger'; a.stun = 40; a.t = 0; a.move = null; a.vx = -dir * 1.6;
      a.body.impulse(-dir * a.f, 0.9, 0.2);
      a.redFlash = 20;
    } else wave.dead = true;
    this.hitstop = 13;
    this.emit('parry', { who: b, by: a, x: cp.x, y: cp.y + 0.15, dir });
  }

  // ---------------------------------------------------------------- throws
  tryGrab(a, b) {
    const dx = Math.abs(b.x - a.x);
    const reach = a.move.reach[1] + 0.05;
    if (dx > reach) return;
    if (b.state === 'throw' && b.moveT <= b.move.startup + 1 && !b.grabbed) {
      // both tried to throw: they break apart
      a.state = 'tech'; a.t = 0; b.state = 'tech'; b.t = 0;
      a.vx = -a.f * 2.2; b.vx = -b.f * 2.2;
      this.emit('tech', { who: a, victim: b });
      return;
    }
    if (!b.throwable) return;
    a.grabbed = b; a.grabT = a.moveT;
    b.state = 'thrown'; b.thrower = a; b.t = 0; b.move = null; b.techUntil = this.tick + 10; b.vx = 0;
    this.emit('grab', { who: a, victim: b, x: (a.x + b.x) / 2, y: 1.1 });
  }

  landThrow(a, v) {
    const dmg = Math.round(a.move.dmg * (a.dmgMul || 1));
    v.hp -= dmg;
    this.stats.throws[a.side]++;
    this.stats.dmg[a.side] += dmg;
    this.hitstop = 9;
    a.meter = Math.min(100, a.meter + 10);
    this.emit('throwLand', { who: v, by: a, x: v.body.J.pelvis.x, y: 0.15, dmg, dir: Math.sign(v.x - a.x) || 1 });
  }

  endThrow(a, v) {
    v.y = 0; v.throwRot = 0;
    v.state = v.hp <= 0 ? 'ko' : 'down'; v.t = 0; v.koT = 0;
    v.body.rot.v = Math.PI / 2; v.body.rot.vel = 0;
  }

  // ---------------------------------------------------------------- projectiles
  spawnWave(a) {
    const mv = a.move;
    this.waves.push({ x: a.x + a.f * 1.1, dir: a.f, speed: mv.wave.speed, life: mv.wave.life, owner: a, mv, dead: false, t: 0 });
    this.emit('wave', { who: a, x: a.x + a.f * 1.1 });
  }

  updateWaves() {
    for (const p of this.f) {
      if (p.state === 'attack' && p.move.wave && p.moveT === p.move.startup) this.spawnWave(p);
      if (p.state === 'attack' && p.move.lash && p.moveT === p.move.startup) this.emit('lash', { who: p });
    }
    for (const w of this.waves) {
      w.t++;
      w.x += w.dir * w.speed * this.dt;
      if (w.t > w.life || Math.abs(w.x) > WALL + 1) w.dead = true;
      if (w.dead) continue;
      const b = this.f[1 - w.owner.side];
      if (Math.abs(w.x - b.x) < 0.4 && b.y < 0.35 && this.hittable(b)) {
        this.contact(w.owner, b, { ...w.mv, dmg: w.mv.wave.dmg, kd: true }, w);
      }
    }
    for (let i = this.waves.length - 1; i >= 0; i--) if (this.waves[i].dead) this.waves.splice(i, 1);
  }

  // ---------------------------------------------------------------- space
  separate() {
    const [a, b] = this.f;
    for (const p of this.f) {
      if (p.x < -WALL) { p.x = -WALL; if (p.vx < 0) p.vx = 0; }
      if (p.x > WALL) { p.x = WALL; if (p.vx > 0) p.vx = 0; }
    }
    const pass = (p) => (p.state === 'attack' && p.move.passThrough && p.activeNow) || p.state === 'thrown' || p.grabbed || p.y > 0.3 || p.state === 'down' || p.state === 'ko';
    if (!pass(a) && !pass(b) && !(a.state === 'attack' && a.move.passThrough) && !(b.state === 'attack' && b.move.passThrough)) {
      const d = b.x - a.x;
      const min = a.def.half + b.def.half;
      if (Math.abs(d) < min) {
        const s = Math.sign(d) || (a.f > 0 ? 1 : -1);
        const over = min - Math.abs(d);
        let pa = over / 2, pb = over / 2;
        if (Math.abs(a.x - s * pa) > WALL) { pb += pa; pa = 0; }
        if (Math.abs(b.x + s * pb) > WALL) { pa += pb; pb = 0; }
        a.x -= s * pa; b.x += s * pb;
      }
    }
    const sep = b.x - a.x;
    if (Math.abs(sep) > MAX_SEP) {
      const over = Math.abs(sep) - MAX_SEP;
      const s = Math.sign(sep);
      // pull back whoever is moving away
      const av = -a.vx * s, bv = b.vx * s;
      if (av >= bv) a.x += s * over; else b.x -= s * over;
    }
  }

  updateFacing() {
    for (const p of this.f) {
      const o = this.f[1 - p.side];
      if (!(p.neutral || p.state === 'getup' || p.state === 'block' || p.state === 'hit' || p.state === 'tech')) continue;
      if (!p.grounded) continue;
      const want = Math.sign(o.x - p.x) || p.f;
      if (want !== p.f && Math.abs(o.x - p.x) > 0.08) {
        p.f = want; p.body.turn(want);
        this.emit('turn', { who: p });
      }
    }
  }

  // ---------------------------------------------------------------- round end
  checkKO() {
    if (this.phase !== 'fight') return;
    for (const p of this.f) {
      if (p.hp > 0) continue;
      const o = this.f[1 - p.side];
      if (this.rival && p.side === 1 && p.form === 1) { this.beginTransform(p, o); return; }
      this.roundWon(o, p, 'ko');
      return;
    }
  }

  timeOut() {
    const [a, b] = this.f;
    const ra = a.hp / a.maxHp, rb = b.hp / b.maxHp;
    if (Math.abs(ra - rb) < 0.005) { this.emit('draw', {}); this.phase = 'roundEnd'; this.pt = 0; return; }
    const w = ra > rb ? a : b, l = ra > rb ? b : a;
    if (this.rival && l.side === 1 && l.form === 1) { l.hp = 0; this.beginTransform(l, w); return; }
    this.roundWon(w, l, 'time');
  }

  roundWon(w, l, how) {
    this.rounds[w.side]++;
    const decisive = this.rounds[w.side] >= 2;
    this.emit('ko', { winner: w.side, loser: l.side, how, decisive, perfect: w.hp >= w.maxHp });
    if (how === 'time' && l.state !== 'fall' && l.state !== 'ko') { l.state = 'fall'; l.t = 0; l.vy = 1.5; l.vx = -l.f * 1.2; l.hp = 0; }
    if (decisive) {
      this.winner = w.side;
      this.beginFinish(w, l);
    } else {
      this.phase = 'ko'; this.pt = 0;
      w.state = 'win'; w.winT = 0; w.move = null;
    }
  }

  beginFinish(w, l) {
    this.phase = 'finish'; this.pt = 0;
    const tip = w.body.J.wTip, base = w.body.J.wBase;
    // the last stroke crosses the loser low, through the hips, so it lies across the painting
    const J = l.body.J;
    const fx = J.pelvis.x * 0.7 + J.mid.x * 0.3, fy = Math.min(1.0, J.pelvis.y * 0.7 + J.mid.y * 0.3);
    this.finish = { winner: w.side, loser: l.side, x: fx, y: fy, tipX: tip.x, tipY: tip.y, baseX: base.x, baseY: base.y, f: w.f, seed: this.rng.next() };
    this.emit('finish', { winner: w.side, x: fx, y: fy, f: w.f });
  }

  updateFinish() {
    // the world is frozen while the last stroke is painted, then the loser settles and the winner stands
    const fz = this.finish;
    for (const p of this.f) { if (p.flash > 0) p.flash--; }
    if (this.pt < 150) { this.updateBodies(true); return; }
    const [a, b] = this.f;
    const w = this.f[fz.winner];
    if (w.state !== 'win') { w.state = 'win'; w.winT = 0; w.move = null; }
    a.tick(this, b); b.tick(this, a);
    this.updateBodies(false);
    if (this.pt === 150) this.emit('settle', {});
    if (this.pt > 260) { this.phase = 'done'; this.emit('matchOver', { winner: fz.winner }); }
  }

  // ---------------------------------------------------------------- the rival's second form
  beginTransform(h, p) {
    this.phase = 'transform'; this.pt = 0;
    h.state = 'transform'; h.move = null; h.vx = 0;
    this.transform = { h, p };
    this.waves.length = 0;
    this.emit('transform', { who: h, x: h.x });
  }

  updateTransform() {
    const { h, p } = this.transform;
    const b = h.body;
    if (this.pt < 70) b.dissolve = Math.min(1, this.pt / 60);
    if (this.pt === 70) {
      // rise as the second form
      h.form = 2;
      h.maxHp = 1050; h.hp = 0;
      h.speedMul = 1.18; h.reachMul = 1.15; h.dmgMul = 1.12;
      makeSecondForm(h);
      h.x = clamp(h.x, -WALL + 1, WALL - 1);
      this.emit('rise', { who: h, x: h.x });
    }
    if (this.pt > 70) {
      h.hp = Math.min(h.maxHp, h.hp + h.maxHp / 80);
      b.dissolve = Math.max(0, 1 - (this.pt - 90) / 60);
    }
    if (p.state !== 'idle' && p.state !== 'guard' && p.state !== 'walk' && p.state !== 'win') {
      p.tick(this, h);
    } else { p.state = 'idle'; p.vx = 0; }
    if (this.pt === 60) { p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.25); this.emit('heal', { who: p }); }
    this.updateBodies(false);
    if (this.pt >= 170) {
      h.hp = h.maxHp; h.state = 'idle'; h.t = 0; b.dissolve = 0;
      this.phase = 'fight'; this.pt = 0;
      this.emit('begin', { second: true });
    }
  }
}

// Faster, longer, wetter: Hollow Unbound.
export function makeSecondForm(h) {
  const src = FIGHTERS.hollow.moves;
  const moves = {};
  const sp = 1 / 1.22;
  for (const id in src) {
    const m = src[id];
    const c = { ...m };
    if (m.kind !== 'throw') {
      c.startup = Math.max(4, Math.round(m.startup * sp));
      c.recovery = Math.round(m.recovery * sp);
      c.active = m.active + 1;
      c.total = c.startup + c.active + c.recovery;
      c.keys = m.keys.map((k) => ({ ...k, f: Math.max(1, Math.round(k.f * sp)) }));
      c.root = m.root ? m.root.map(([f, d]) => [Math.round(f * sp), d * 1.15]) : m.root;
      c.dmg = Math.round(m.dmg * 1.1);
    }
    moves[id] = c;
  }
  moves.s.reach = [0.6, 4.4];
  moves.h.armor = [3, 14];
  h.def = { ...h.def, moves, walk: h.def.walk * 1.2, name: 'Hollow', title: 'Unbound' };
}
