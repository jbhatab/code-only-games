// The run: title, three battles with page turns between them, and the end.
import { TICK, T_CREW } from './config.js';
import { Sim, R_FORMED, R_GONE, M_DEAD, M_GONE, M_ROUT } from './sim.js';
import { World } from './world.js';
import { EnemyAI } from './ai.js';
import { BATTLES, startingRoster, REINFORCE, refill, deploy } from './battles.js';
import { clamp, smooth, storageGet, storageSet } from './util.js';

export const TURN = { fold: 0.9, curl: 2.1, rise: 1.5 };
const TURN_LEN = TURN.fold + TURN.curl + TURN.rise;

export class Game {
  constructor() {
    this.world = new World();
    this.sim = new Sim(this.world);
    this.ai = new EnemyAI(this.sim, this.world);
    this.phase = 'title';
    this.sub = 'title';
    this.subT = 0;
    this.battle = 0;
    this.time = 0;
    this.battleTime = 0;
    this.score = 0;
    this.win = false;
    this.over = false;
    this.roster = startingRoster();
    this.stand = 1;       // soldiers standing (0 flat in the page)
    this.turnT = -1;      // page turn clock, -1 when not turning
    this.spread = 0;      // which spread the pages show
    this.nextSpread = 0;
    this.capture = 0;
    this.notes = [];
    this.noteSeq = 0;
    this.best = parseInt(storageGet('marginalia.best', '0'), 10) || 0;
    this.bot = null;
    this.input = null;
    this.listeners = [];
    this.stats = { kills: 0, lost: 0, battlesWon: 0 };
    this.ai.onNote = (kind, side) => {
      if (kind === 'flank') {
        // two rides at once on opposite sides read as one warning
        const last = this.notes[this.notes.length - 1];
        if (last && last.flank && last.flank !== side && this.time - last.t < 3) {
          last.text = 'The Count sends his knights round both your flanks!';
          return;
        }
        this.note('The Count sends his knights round your ' + this.sideName(side) + '!', 'warn');
        this.notes[this.notes.length - 1].flank = side;
      }
      if (kind === 'sally') this.note('Knights sally from the postern! Guard your engines!', 'warn');
    };
    // the title shows the first spread at rest
    deploy(this.sim, this.world, this.ai, 0, this.roster);
    this.world.rise = 1;
  }

  sideName(side) {
    // side is along the enemy's lateral axis; turn it into words the player sees
    return side < 0 ? 'right flank' : 'left flank';
  }

  note(text, kind = 'info') {
    this.notes.push({ text, kind, t: this.time, id: ++this.noteSeq });
    if (this.notes.length > 6) this.notes.shift();
    if (this.listeners) this.fire('note', kind);
  }

  on(fn) { this.listeners.push(fn); }
  fire(type, data) { for (const f of this.listeners) f(type, data); }

  start() {
    this.phase = 'play';
    this.over = false;
    this.win = false;
    this.score = 0;
    this.time = 0;
    this.battle = 0;
    this.capture = 0;
    this.roster = startingRoster();
    this.runSeed = this.fixedSeed ?? Math.floor(Math.random() * 100000);
    this.stats = { kills: 0, lost: 0, battlesWon: 0 };
    this.notes.length = 0;
    this.beginBattle(0);
    this.fire('start');
  }

  beginBattle(index) {
    this.battle = index;
    deploy(this.sim, this.world, this.ai, index, this.roster, this.runSeed || 0);
    this.spread = index;
    this.nextSpread = index;
    this.world.rise = 1;
    this.stand = 1;
    this.sub = 'intro';
    this.subT = 0;
    this.battleTime = 0;
    this.capture = 0;
    this.fire('battle', index);
  }

  tick() {
    const dt = TICK;
    this.time += dt;
    this.subT += dt;
    const sim = this.sim;
    if (this.input) this.input.tick(dt);
    if (this.phase === 'title') {
      sim.tick(dt);
      return;
    }
    if (this.phase === 'over') {
      sim.tick(dt);
      return;
    }
    if (this.bot && this.bot.on) this.bot.update(dt);
    switch (this.sub) {
      case 'intro':
        sim.tick(dt);
        if (this.subT > 2.4) { this.sub = 'battle'; this.subT = 0; this.note(BATTLES[this.battle].note, 'info'); }
        break;
      case 'battle':
        this.battleTime += dt;
        sim.tick(dt);
        this.ai.update(dt);
        this.fatigue(dt);
        if (this.world.capture) this.updateCapture(dt);
        if (sim.tickN % 10 === 0) this.checkEnd();
        break;
      case 'won':
        sim.tick(dt);
        if (this.subT > 3.6) {
          if (this.battle < BATTLES.length - 1) this.beginTurn();
          else this.finish(true);
        }
        break;
      case 'lost':
        sim.tick(dt);
        if (this.subT > 3.0) this.finish(false);
        break;
      case 'turn':
        this.updateTurn(dt);
        break;
    }
    this.score = this.computeScore();
  }

  // late in a long fight both sides tire, so nothing stalls forever
  fatigue(dt) {
    if (this.battleTime < 150) return;
    for (const R of this.sim.regs) if (R.state === R_FORMED && !R.garrison) R.morale -= 0.5 * dt;
  }

  updateCapture(dt) {
    if (this.sim.tickN % 6 !== 0) return;
    const C = this.world.capture, s = this.sim;
    let pc = 0, ec = 0;
    for (let i = 0; i < s.n; i++) {
      const m = s.mode[i];
      if (m === M_DEAD || m === M_GONE || m === M_ROUT || s.perch[i] > 0.5) continue;
      const dx = s.x[i] - C.x, dz = s.z[i] - C.z;
      if (dx * dx + dz * dz > C.r * C.r) continue;
      if (s.team[i] === 0) pc++; else ec++;
    }
    const step = dt * 6;
    if (pc >= 6 && ec * 2 < pc) this.capture += step / 11;
    else if (ec > pc) this.capture -= step / 7;
    this.capture = clamp(this.capture, 0, 1);
    this.capturing = pc >= 6 && ec * 2 < pc;
  }

  checkEnd() {
    const s = this.sim;
    let enemy = 0, player = 0;
    for (const R of s.regs) {
      if (R.state !== R_FORMED || R.alive <= 0) continue;
      if (R.team === 1 && !R.garrison) enemy++;
      if (R.team === 0) player++;
    }
    if (enemy === 0 || this.capture >= 1) this.winBattle();
    else if (player === 0) this.loseBattle();
  }

  winBattle() {
    this.sub = 'won';
    this.subT = 0;
    this.stats.battlesWon++;
    // every enemy left throws down and runs, the garrison too
    for (const R of this.sim.regs) {
      if (R.team === 1 && R.state === R_FORMED) { R.garrison = false; R.morale = 0; this.sim.rout(R); }
    }
    for (let i = 0; i < this.sim.n; i++) if (this.sim.team[i] === 0) this.sim.cheer[i] = 2.5 + this.sim.seed[i];
    this.bankBattle();
    this.note(this.battle < 2 ? BATTLES[this.battle].folio + ' is won!' : 'The castle is taken!', 'win');
    this.fire('won', this.battle);
  }

  loseBattle() {
    this.sub = 'lost';
    this.subT = 0;
    this.bankBattle();
    this.note('Your army breaks and flees the page.', 'lose');
    this.fire('lost', this.battle);
  }

  bankBattle() {
    const s = this.sim;
    this.stats.kills += s.kills[0];
    this.stats.lost += s.kills[1];
    this.battleScore = (this.battleScore || 0);
    this.banked = (this.banked || 0) + s.kills[0] * 10 + (this.sub === 'won' ? 1000 + Math.max(0, 180 - this.battleTime) * 4 : 0);
    // carry the survivors over
    for (const R of s.regs) {
      if (R.team !== 0 || !R.roster) continue;
      R.roster.n = R.state === R_GONE ? 0 : R.alive;
    }
  }

  computeScore() {
    if (this.phase === 'title') return 0;
    const live = this.sub === 'won' || this.sub === 'lost' || this.sub === 'turn' || this.phase === 'over' ? 0 : this.sim.kills[0] * 10;
    return Math.round((this.banked || 0) + live + (this.finalBonus || 0));
  }

  beginTurn() {
    this.sub = 'turn';
    this.subT = 0;
    this.turnT = 0;
    this.swapped = false;
    this.nextSpread = this.battle + 1;
    this.fire('turn', this.nextSpread);
  }

  updateTurn(dt) {
    const t = (this.turnT += dt);
    if (t < TURN.fold) {
      const k = smooth(t / TURN.fold);
      this.world.rise = 1 - k;
      this.stand = 1 - k;
      this.sim.tick(dt);
    } else if (!this.swapped) {
      this.swapped = true;
      // the next spread: survivors plus fresh men
      refill(this.roster);
      for (const r of REINFORCE[this.battle + 1]) this.roster.push(Object.assign({}, r));
      deploy(this.sim, this.world, this.ai, this.battle + 1, this.roster);
      this.battle++;
      this.world.rise = 0;
      this.stand = 0;
    } else if (t < TURN.fold + TURN.curl) {
      this.world.rise = 0;
      this.stand = 0;
    } else if (t < TURN_LEN) {
      const k = (t - TURN.fold - TURN.curl) / TURN.rise;
      this.world.rise = clamp(k * 1.25, 0, 1);
      this.stand = clamp(k * 1.4 - 0.1, 0, 1);
      this.spread = this.nextSpread;
    } else {
      this.turnT = -1;
      this.spread = this.nextSpread;
      this.world.rise = 1;
      this.stand = 1;
      this.sub = 'intro';
      this.subT = 0;
      this.battleTime = 0;
      this.capture = 0;
      this.fire('battle', this.battle);
    }
  }

  finish(win) {
    this.phase = 'over';
    this.over = true;
    this.win = win;
    let alive = 0;
    for (const R of this.sim.regs) if (R.team === 0 && R.state !== R_GONE) alive += R.alive;
    this.finalBonus = win ? alive * 5 + 2000 : 0;
    this.score = this.computeScore();
    if (this.score > this.best) { this.best = this.score; storageSet('marginalia.best', this.best); }
    this.fire('over', win);
  }

  // the player's regiments that still answer orders
  playerRegs() { return this.sim.regs.filter((R) => R.team === 0 && R.state === R_FORMED && R.alive > 0); }

  state() {
    const s = this.sim;
    const regs = (team) => s.regs.filter((R) => R.team === team && R.state !== R_GONE && R.alive > 0).length;
    const formed = (team) => s.regs.filter((R) => R.team === team && R.state === R_FORMED && R.alive > 0).length;
    let engines = 0;
    for (const E of s.engines) if (E.alive && E.team === 0) engines++;
    let gate = null;
    if (this.world.sections) gate = this.world.sections.filter((q) => q.alive).length;
    return {
      phase: this.phase,
      time: Math.round(this.time * 100) / 100,
      score: this.score,
      over: this.over,
      win: this.win,
      battle: this.battle + 1,
      sub: this.sub,
      battleTime: Math.round(this.battleTime * 10) / 10,
      soldiers: s.aliveCount(0) + s.aliveCount(1),
      player: s.aliveCount(0),
      enemy: s.aliveCount(1),
      playerFormed: formed(0),
      enemyFormed: formed(1),
      playerRegs: regs(0),
      enemyRegs: regs(1),
      kills: this.stats.kills + (this.sub === 'battle' || this.sub === 'intro' ? s.kills[0] : 0),
      lost: this.stats.lost + (this.sub === 'battle' || this.sub === 'intro' ? s.kills[1] : 0),
      capture: Math.round(this.capture * 100) / 100,
      wallsStanding: gate,
      playerEngines: engines,
      best: this.best,
    };
  }
}
