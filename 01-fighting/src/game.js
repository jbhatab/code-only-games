// The whole run: title with fighter choice, a ladder of three duels, the rival's second form,
// the end screen, scoring, the computer opponent's growing insight, and staged scenes for tests.

import { Match, makeSecondForm } from './match.js';
import { Fighter } from './fighter.js';
import { Brain, HabitModel, LEVELS, LEVEL_FORM2, LEVEL_BOT } from './ai.js';
import { FIGHTERS, PLAYABLE, STAGES } from './data.js';
import { Fx } from './render/fx.js';
import { store, clamp } from './util.js';

const IDLE_INPUT = { mx: 0, guard: false, light: false, heavy: false, special: false, throw: false, dash: 0 };

export class Game {
  constructor(input, audio) {
    this.input = input;
    this.audio = audio;
    this.dt = 1 / 60;
    this.ticks = 0;
    this.fx = new Fx();
    this.phase = 'title';
    this.time = 0;       // seconds in play
    this.clock = 0;      // seconds since boot (sim)
    this.score = 0;
    this.best = store.get('lastStroke.best', 0);
    this.pick = store.get('lastStroke.pick', 'reed');
    if (!PLAYABLE.includes(this.pick)) this.pick = 'reed';
    this.botOn = false;
    this.botBrain = new Brain(LEVEL_BOT, { seed: 31, learn: false });
    this.msgs = [];      // HUD messages
    this.popups = [];
    this.whisper = null;
    this.match = null;
    this.fight = 0;
    this.sub = 'title';
    this.subT = 0;
    this.result = null;
    this.liveAudio = true;
    this.buildTitle();
  }

  // ---------------------------------------------------------------- title
  buildTitle() {
    this.titleF = PLAYABLE.map((id, i) => {
      const f = new Fighter(id, i === 0 ? 0 : 1);
      f.resetRound((i - 1) * 2.15, i === 2 ? -1 : 1);
      f.demoT = 60 + i * 50;
      return f;
    });
    this.fx.reset();
  }

  select(id) {
    if (!PLAYABLE.includes(id)) return;
    if (this.pick !== id) {
      this.pick = id;
      store.set('lastStroke.pick', id);
      const f = this.titleF.find((t) => t.id === id);
      if (f) this.titleDemo(f, 's');
      this.audio.ui('select');
    }
  }

  titleDemo(f, id) {
    const mv = f.def.moves[id];
    f.state = 'attack'; f.move = mv; f.moveT = 0; f.hits = 0; f.contact = false;
    for (const k in f.pose) f.startPose[k] = f.pose[k];
  }

  tickTitle() {
    const fake = this.titleStage || (this.titleStage = { dt: this.dt, tick: 0, wind: 0, emit() {}, canFight: false });
    fake.tick++;
    fake.wind = Math.sin(fake.tick * 0.01) * 0.8;
    for (const f of this.titleF) {
      f.t++;
      if (f.state === 'attack') {
        f.moveT++;
        if (f.moveT >= f.move.total) { f.toNeutral(); f.demoT = 140 + ((f.side * 37 + fake.tick) % 90); }
      } else {
        f.demoT--;
        if (f.demoT <= 0) this.titleDemo(f, f.id === this.pick ? (fake.tick % 3 ? 'h' : 's') : (fake.tick % 2 ? 'l1' : 'h'));
      }
      f.updateBody(fake, null, false);
    }
  }

  // ---------------------------------------------------------------- run
  start(pick) {
    if (pick) this.select(pick);
    this.phase = 'play';
    this.time = 0;
    this.score = 0;
    this.fight = 0;
    this.result = null;
    this.habits = new HabitModel();
    this.ladder = PLAYABLE.filter((id) => id !== this.pick);
    // the heavier opponent second
    this.ladder.sort((a, b) => FIGHTERS[a].hp - FIGHTERS[b].hp);
    this.ladder.push('hollow');
    this.totals = { parries: 0, counters: 0, hits: 0, throws: 0, perfect: 0, rounds: 0, reads: 0 };
    this.beginLadder();
    this.audio.music('play');
  }

  beginLadder() {
    this.sub = 'ladder';
    this.subT = 0;
    this.match = null;
    this.fx.reset();
    this.msgs.length = 0;
  }

  beginFight() {
    const opp = this.ladder[this.fight];
    this.match = new Match({ p1: this.pick, p2: opp, fight: this.fight, stage: this.fight, seed: 17 + this.fight * 13 });
    this.cpu = new Brain(LEVELS[this.fight], { seed: 51 + this.fight, learn: true, habits: this.habits });
    this.cpu.insight = Math.max(LEVELS[this.fight].insight, this.cpuInsight || 0);
    this.botBrain = new Brain(LEVEL_BOT, { seed: 31 + this.fight, learn: false });
    this.sub = 'match';
    this.subT = 0;
    this.fx.reset();
    this.fx.clearStains = true;
    this.input.clear();
  }

  get player() { return this.match ? this.match.f[0] : null; }
  get enemy() { return this.match ? this.match.f[1] : null; }

  tick() {
    const dt = this.dt;
    this.ticks++;
    this.clock += dt;
    if (this.phase === 'title') { this.tickTitle(); this.fx.update(dt, null); this.ageHud(dt); return; }
    if (this.phase === 'over') {
      this.subT++;
      if (this.match && this.match.phase !== 'done') this.match.update([IDLE_INPUT, IDLE_INPUT]);
      this.fx.update(dt, this.match);
      this.ageHud(dt);
      return;
    }
    this.time += dt;
    this.subT++;
    if (this.sub === 'ladder') {
      if (this.subT === 1) this.audio.sfx('gong', 0.5);
      // the interstitial can be skipped by any press
      const skip = this.subT > 40 && (this.input.q.light || this.input.q.heavy || this.botOn);
      if (this.subT > 150 || skip) { this.input.clear(); this.beginFight(); }
      this.ageHud(dt);
      return;
    }
    const m = this.match;
    let inP;
    if (this.botOn) {
      const out = this.botBrain.think(m, m.f[0], m.f[1]);
      this.input.setVirtual(out);
      inP = this.input.frame();
    } else {
      this.input.setVirtual(null);
      inP = this.input.frame();
    }
    const inC = this.cpu.think(m, m.f[1], m.f[0]);
    const before = m.events.length;
    m.update([inP, inC]);
    // events
    const evs = m.events;
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.done) continue;
      e.done = true;
      this.onEvent(e, m);
    }
    if (evs.length > 200) evs.splice(0, evs.length - 100);
    this.fx.update(dt, m);
    this.ageHud(dt);
    if (m.phase === 'done') this.matchOver(m);
  }

  onEvent(e, m) {
    this.fx.onEvent(e, m);
    this.audio.onEvent(e, m, this);
    const P = m.f[0];
    switch (e.type) {
      case 'hit': {
        if (e.by === P) {
          this.score += e.dmg + (e.counter ? 120 : 0);
          this.totals.hits++;
          if (e.counter) this.totals.counters++;
        }
        const tgt = e.who;
        if (e.counter) this.popup('Counter', e.x, e.y + 0.35, true);
        if (tgt.combo >= 2) {
          // one combo count at a time: the new number replaces the old
          this.popups = this.popups.filter((q) => !q.combo);
          this.popup(tgt.combo + ' strokes', tgt.x, 2.7, false, e.by.side);
          this.popups[this.popups.length - 1].combo = true;
        }
        break;
      }
      case 'parry':
        this.popup('Parry', e.x, e.y + 0.5, true);
        if (e.who === P) { this.score += 150; this.totals.parries++; }
        break;
      case 'clash': this.popup('Clash', e.x, e.y + 0.5, false); break;
      case 'armor': this.popup('Unmoved', e.x, e.y + 0.5, false); break;
      case 'tech': this.popup('Broken', (e.who.x + e.victim.x) / 2, 1.9, false); break;
      case 'throwLand': if (e.by === P) { this.score += e.dmg; this.totals.throws++; } break;
      case 'read':
        this.whisper = { text: 'it reads ' + e.what, t: 0 };
        this.totals.reads++;
        break;
      case 'roundIntro': {
        const fin = e.final;
        const txt = m.rival && m.f[1].form === 2 && fin ? 'Final Round' : fin ? 'Final Round' : 'Round ' + ['One', 'Two', 'Three', 'Four', 'Five'][Math.min(4, e.round)];
        this.say(txt, 70, 'round');
        break;
      }
      case 'begin': this.say(e.second ? 'Unbound' : 'Begin', 40, 'begin'); break;
      case 'ko': {
        const won = e.winner === 0;
        if (won) { this.score += 500 + Math.round(m.f[0].hp / m.f[0].maxHp * 400); this.totals.rounds++; }
        if (won && e.perfect) { this.score += 1000; this.totals.perfect++; this.say('Unblemished', 90, 'ko'); }
        else if (!e.decisive) this.say(e.how === 'time' ? 'Time' : 'Felled', 80, 'ko');
        break;
      }
      case 'draw': this.say('Even', 80, 'ko'); break;
      case 'transform': this.say('', 1, 'ko'); this.whisper = { text: 'the ink will not dry', t: 0 }; break;
      case 'finish': break;
      default: break;
    }
  }

  matchOver(m) {
    const won = m.winner === 0;
    this.cpuInsight = this.cpu.insight;
    if (won) {
      this.score += 1500 + Math.round(Math.max(0, 45 * 60 - this.time * 10));
      if (this.fight >= 2) return this.finishRun(true);
      this.fight++;
      this.beginLadder();
    } else {
      this.finishRun(false);
    }
  }

  finishRun(won) {
    this.phase = 'over';
    this.subT = 0;
    this.result = { won, opponent: this.ladder[this.fight], fight: this.fight };
    if (this.score > this.best) { this.best = this.score; store.set('lastStroke.best', this.best); this.result.newBest = true; }
    this.audio.music(won ? 'win' : 'lose');
  }

  toTitle() {
    this.phase = 'title';
    this.match = null;
    this.buildTitle();
    this.audio.music('title');
  }

  // ---------------------------------------------------------------- HUD messages
  say(text, life, kind) { this.msgs.push({ text, t: 0, life: life / 60, kind }); if (this.msgs.length > 4) this.msgs.shift(); }
  popup(text, x, y, red, side) { this.popups.push({ text, x, y, t: 0, red, side }); if (this.popups.length > 8) this.popups.shift(); }
  ageHud(dt) {
    // aged in place: nothing is allocated per tick
    for (let i = this.msgs.length - 1; i >= 0; i--) { const m = this.msgs[i]; m.t += dt; if (m.t >= m.life) this.msgs.splice(i, 1); }
    for (let i = this.popups.length - 1; i >= 0; i--) { const p = this.popups[i]; p.t += dt; if (p.t >= 0.9) this.popups.splice(i, 1); }
    if (this.whisper) { this.whisper.t += dt; if (this.whisper.t > 3.2) this.whisper = null; }
  }

  // ---------------------------------------------------------------- staged scenes for the test rig
  stage(name) {
    this.audio.quiet = true;
    const run = (n) => { for (let i = 0; i < n; i++) this.tick(); };
    if (name === 'title') { this.toTitle(); run(30); this.audio.quiet = false; return; }
    if (name === 'end') {
      // the last round against the rival's second form, won with a heavy stroke: the painting freezes
      this.pick = 'reed';
      this.start();
      this.fight = 2;
      this.beginFight();
      const m = this.match;
      this.score = 6420;
      this.paintHistory(m, 12);
      m.phase = 'fight'; m.pt = 0;
      m.rounds = [1, 1];
      const [a, b] = m.f;
      makeSecondForm(b);
      b.form = 2; b.maxHp = 1050;
      a.x = -0.75; b.x = 0.75; a.body.reset(a.x, 1, a.def.pose); b.body.reset(b.x, -1, b.def.pose);
      b.hp = 40; a.hp = 420;
      this.fx.floodTarget = 1; this.fx.flood = 1;
      this.msgs.length = 0;
      a.startMove(m, 'h');
      for (let i = 0; i < 400; i++) {
        m.update([IDLE_INPUT, IDLE_INPUT]);
        for (const e of m.events) if (!e.done) { e.done = true; this.onEvent(e, m); }
        this.fx.update(this.dt, m);
        this.ageHud(this.dt);
        this.ticks++;
        if (m.phase === 'finish' && m.pt >= 118) break;
      }
      this.msgs.length = 0;
      this.audio.quiet = false;
      return;
    }
    // play scenes
    const cfg = {
      hero: { pick: 'reed', fight: 2, form: 1, dist: 1.65, a: 'h', b: null, pre: 12, history: 10 },
      action: { pick: 'wren', fight: 1, form: 1, dist: 1.45, a: 'l1', b: null, pre: 0, history: 8, combo: true },
      peak: { pick: 'reed', fight: 2, form: 2, dist: 2.6, a: null, b: 's', pre: 0, history: 16, parry: true },
    }[name];
    if (!cfg) return;
    this.pick = cfg.pick;
    this.start();
    this.fight = cfg.fight;
    this.beginFight();
    const m = this.match;
    const [a, b] = m.f;
    if (cfg.form === 2) {
      b.form = 2; b.maxHp = 1050; b.hp = 900;
      b.speedMul = 1.18; b.reachMul = 1.15; b.dmgMul = 1.12;
      this.fx.flood = 1; this.fx.floodTarget = 1;
      m.rounds = [1, 0];
    }
    this.paintHistory(m, cfg.history);
    m.phase = 'fight'; m.pt = 0;
    a.x = -cfg.dist / 2; b.x = cfg.dist / 2;
    a.body.reset(a.x, 1, a.def.pose); b.body.reset(b.x, -1, b.def.pose);
    a.hp = Math.round(a.maxHp * 0.62); b.hp = Math.round(b.maxHp * (cfg.form === 2 ? 0.8 : 0.45));
    a.meter = 75; b.meter = 75;
    this.msgs.length = 0;
    if (cfg.form === 2) {
      // second form: the red brush lashes, the player answers with a parry
      makeSecondForm(b);
      b.startMove(m, 's');
      const hitAt = b.move.startup;
      for (let i = 0; i < 80; i++) {
        const left = b.move ? b.move.startup - b.moveT : 0;
        const inp = { ...IDLE_INPUT, guard: left <= 3 };
        m.update([inp, IDLE_INPUT]);
        for (const e of m.events) if (!e.done) { e.done = true; this.onEvent(e, m); }
        this.fx.update(this.dt, m);
        if (m.hitstop > 0 && m.hitstop < 9) break;
      }
      void hitAt;
    } else if (cfg.combo) {
      const seq = ['light', null, null, null, null, null, 'light', null, null, null, null, null, null, 'light', null, null, null, null, null, null, null, 'light'];
      for (let i = 0; i < 70; i++) {
        const k = seq[i];
        const inp = { ...IDLE_INPUT };
        if (k) inp[k] = true;
        if (i === 0) inp.light = true;
        m.update([inp, IDLE_INPUT]);
        for (const e of m.events) if (!e.done) { e.done = true; this.onEvent(e, m); }
        this.fx.update(this.dt, m);
        if (i > 34 && m.hitstop > 0 && m.hitstop < 3) break;
      }
    } else {
      a.startMove(m, cfg.a);
      for (let i = 0; i < 80; i++) {
        m.update([IDLE_INPUT, IDLE_INPUT]);
        for (const e of m.events) if (!e.done) { e.done = true; this.onEvent(e, m); }
        this.fx.update(this.dt, m);
        if (m.hitstop > 0 && m.hitstop < 7) break;
      }
    }
    this.audio.quiet = false;
  }

  // Leave the marks of an earlier fight on the sheet.
  paintHistory(m, n) {
    const fx = this.fx;
    const r = fx.rng;
    n = Math.ceil(n * 0.5);
    for (let i = 0; i < n; i++) {
      const x = r.range(-3.5, 3.5), y = r.range(0.7, 1.4);
      const dir = r.chance(0.5) ? 1 : -1;
      fx.onEvent({ type: 'hit', x, y, dir, big: r.chance(0.4), counter: r.chance(0.12), kind: 'light', by: m.f[r.chance(0.5) ? 0 : 1], who: m.f[0] }, m);
    }
    for (let i = 0; i < 2; i++) {
      fx.onEvent({ type: 'land', who: { body: { J: { pelvis: { x: r.range(-3, 3) } } }, f: 1 } }, m);
    }
    for (let i = 0; i < 160; i++) fx.update(this.dt, m);
    fx.trails.forEach((t) => t.forEach((q) => { q.n = 0; }));
    fx.flicks.length = 0; fx.splats.length = 0;
    fx.shake = 0; fx.punch = 0;
  }
}
