// The rules: possession, check ball, clearing, the shot clock, scoring to 11, heat,
// blocks, steals, ankle breakers, rebounds, and the replay recorder. Pure simulation.
import { V3, Rng, clamp, lerp, wrapAngle } from './util.js';
import { RIM, BALL_R, DT, CHECK_Z, WIN_SCORE, SHOT_CLOCK, beyondArc, ATHLETES, LADDER } from './config.js';
import { Athlete } from './athlete.js';
import { Ball, solveLaunch, apexLaunch } from './ball.js';
import { Brain } from './ai.js';
import { NB } from './rig.js';
import * as THREE from 'three';

const _v = new V3(), _w = new V3(), _u = new V3(), _p1 = new V3(), _p2 = new V3();

export const REPLAY_FRAMES = 420;
const FRAME_SIZE = (3 + NB * 4 + 1) * 2 + 7 + 72 * 3;

export class Game {
  constructor(seed = 7) {
    this.rng = new Rng(seed);
    this.listeners = [];
    this.ball = new Ball();
    this.phase = 'title';
    this.time = 0;
    this.wind = 0.4;
    this.oppKey = 'flicker';
    this.athletes = [new Athlete(0, 'ace'), new Athlete(1, 'flicker')];
    this.brains = [new Brain(this, 0, 'bot'), new Brain(this, 1, 'flicker')];
    this.botOn = false;
    this.attract = true;
    this.score = [0, 0];
    this.offense = this.athletes[0];
    this.defense = this.athletes[1];
    this.live = false;
    this.needClear = false;
    this.shotClock = SHOT_CLOCK;
    this.phaseT = 0;
    this.hitPause = 0;
    this.slowMo = 1;
    this.sunset = 0;
    this.sunsetTarget = 0;
    this.heatLook = 0;
    this.camPos = new V3(0, 5, 14);
    this.rec = new Float32Array(REPLAY_FRAMES * FRAME_SIZE);
    this.recHead = 0;
    this.recCount = 0;
    this.replay = null;
    this.replayCool = 0;
    this.dunksThisGame = 0;
    this.lastScore = null;
    this.result = null;
    this.stats = { possessions: 0, shots: 0, makes: 0, dunks: 0, blocks: 0, steals: 0, ankles: 0, turnovers: 0, longestRun: 0, run: [0, 0], gameTime: 0, pure: 0 };
    this.flashT = 0;
    this.frozen = [false, false];
    this.pendingCheck = 0;
    this.messages = [];
    this.gameOverT = 0;
  }

  on(fn) { this.listeners.push(fn); }
  emit(type, data) { for (const f of this.listeners) f(type, data || {}, this); }
  other(a) { return a === this.athletes[0] ? this.athletes[1] : this.athletes[0]; }
  get player() { return this.athletes[0]; }
  get opp() { return this.athletes[1]; }

  setOpponent(key) {
    this.oppKey = key;
    const a = new Athlete(1, key);
    this.athletes[1] = a;
    this.brains[1] = new Brain(this, 1, key);
    this.emit('roster', { key });
  }

  // ------------------------------------------------------------------ flow
  newGame(oppKey, attract = false) {
    if (oppKey && oppKey !== this.athletes[1].key) this.setOpponent(oppKey);
    this.attract = attract;
    this.score = [0, 0];
    this.result = null;
    this.sunset = 0; this.sunsetTarget = 0;
    this.dunksThisGame = 0;
    this.replay = null;
    this.replayCool = 0;
    this.stats = { possessions: 0, shots: 0, makes: 0, dunks: 0, blocks: 0, steals: 0, ankles: 0, turnovers: 0, longestRun: 0, run: [0, 0], gameTime: 0, pure: 0 };
    for (const a of this.athletes) {
      a.heat = 0; a.heated = 0; a.hasBall = false;
      a.stats = { pts: 0, fga: 0, fgm: 0, dunks: 0, blocks: 0, steals: 0, ankles: 0, pure: 0, twos: 0 };
    }
    this.gameOverT = 0;
    this.frozen = [false, false];
    this.scripted = null;
    this.phase = attract ? 'attract' : 'intro';
    this.phaseT = 0;
    this.setupCheck(this.athletes[0], true);
    if (!attract) this.emit('intro', { opp: this.athletes[1] });
  }

  setupCheck(offense, instant) {
    this.offense = offense;
    this.defense = this.other(offense);
    const o = this.offense, d = this.defense;
    this.live = false;
    this.needClear = false;
    this.shotClock = SHOT_CLOCK;
    const b = this.ball;
    b.state = 'held'; b.holder = d; b.shot = null; b.shooter = null; b.madeShot = false;
    for (const a of this.athletes) { a.hasBall = false; a.shot = null; a.offBalance = 0; a.input.reset(); }
    d.hasBall = true;
    const ox = this.rng.range(-0.6, 0.6);
    if (instant) {
      o.teleport(ox, CHECK_Z + 0.9, Math.PI);
      d.teleport(ox * 0.5, CHECK_Z - 0.6, 0);
      o.setState('check'); d.setState('check');
      d.animator.ballPos.set(d.pos.x, 1.2, d.pos.z + 0.3);
      d.anim.carrySnap = true;
      this.checkT = 0.9;
    } else {
      o.walkTo = new V3(ox, 0, CHECK_Z + 0.9); o.walkYaw = Math.PI;
      d.walkTo = new V3(ox * 0.5, 0, CHECK_Z - 0.6); d.walkYaw = 0;
      o.setState('walk'); d.setState('walk');
      d.animator.ballPos.copy(b.pos);
      this.checkT = 0.7;
    }
    this.phase = this.phase === 'attract' || this.attract ? 'attract' : (this.phase === 'intro' ? 'intro' : 'check');
    this.checkPhase = 'setup';
    this.phaseT = 0;
    this.stats.possessions++;
  }

  // the bounce pass that starts every possession
  doCheckPass() {
    const d = this.defense, o = this.offense, b = this.ball;
    d.hasBall = false;
    const from = b.pos;
    // aim at a floor point 55% of the way so it bounces up into the hands
    _v.set(lerp(from.x, o.pos.x, 0.58), BALL_R, lerp(from.z, o.pos.z, 0.58));
    const T = 0.3;
    _w.set((_v.x - from.x) / T, 0, (_v.z - from.z) / T);
    _w.y = (_v.y - from.y + 0.5 * 9.81 * T * T) / T;
    b.release(_w, _u.set(0, 0, 0));
    b.state = 'loose';
    b.shooter = null; b.shot = null;
    b.passTo = o;
    b.lastTouch = d;
    this.emit('checkpass', { a: d });
  }

  tick(dt) {
    if (this.hitPause > 0) { this.hitPause -= dt; dt *= 0.12; }
    this.time += dt;
    this.phaseT += dt;
    if (this.replay) { this.tickReplay(dt); return; }
    if (this.replayCool > 0) this.replayCool -= dt;
    const playing = this.phase !== 'title' && this.phase !== 'over';

    // inputs: human or brain
    for (let i = 0; i < 2; i++) {
      const a = this.athletes[i];
      const usesBrain = (i === 1 || this.botOn || this.attract) && !this.frozen[i];
      if (usesBrain) this.brains[i].update(dt, a.input);
      else if (this.frozen[i]) a.input.reset();
    }
    if (this.scripted) this.scripted(this);
    if (!this.live) {
      for (let i = 0; i < 2; i++) {
        const inp = this.athletes[i].input;
        // keep the press so a held shot button after check still works, but no moves
        inp.cross = 0; inp.stepback = false; inp.burst = false; inp.steal = false;
      }
    }

    // flow
    this.flow(dt);

    for (const a of this.athletes) a.tick(dt, this);
    this.separate();
    for (const a of this.athletes) {
      a.animator.update(dt, this);
      for (const e of a.animator.events) this.emit('anim', { a, e });
    }

    // ball
    const b = this.ball;
    if (b.state === 'held' && b.holder) {
      b.pos.copy(b.holder.animator.ballPos);
      b.vel.copy(b.holder.animator.ballVel);
      // spin while dribbling
      b.spin.set(b.vel.z / BALL_R * 0.6, 0, -b.vel.x / BALL_R * 0.6);
      const w = b.spin.length();
      if (w > 0.01) { b.quat.premultiply(_qtmp.setFromAxisAngle(_u.copy(b.spin).divideScalar(w), w * dt)); }
    }
    b.step(dt, this.bodies(), this);
    for (const e of b.events) this.onBallEvent(e);
    if (this.live || this.phase === 'attract') {
      this.checkBlocks();
      this.checkGrabs();
    } else if (b.passTo) {
      this.checkGrabs();
    }

    if (this.live) {
      // clearing
      const h = b.holder;
      if (this.needClear && h === this.offense && beyondArc(h.pos.x, h.pos.z)) {
        this.needClear = false;
        this.emit('cleared', { a: h });
      }
      // shot clock runs while the offense has it
      if (b.state === 'held' && b.holder === this.offense) {
        this.shotClock -= dt;
        if (this.shotClock <= 0) this.turnover('clock');
      } else if (b.state !== 'held' && !b.shooter) {
        this.shotClock -= dt * 0.5;
        if (this.shotClock <= -4) this.turnover('clock');
      }
    }

    // heat drives the look
    let hl = 0;
    for (const a of this.athletes) {
      if (a.heated > 0) hl = Math.max(hl, a === this.player ? 1 : 0.75);
      a.heat = Math.max(0, a.heat - dt * 0.004);
    }
    this.heatLook += (hl - this.heatLook) * (1 - Math.exp(-dt * 2.5));
    this.sunsetTarget = clamp((this.score[0] + this.score[1]) / 19, 0, 1);
    if (this.phase === 'attract') this.sunsetTarget = 0.28 + 0.12 * Math.sin(this.time * 0.05);
    this.sunset += (this.sunsetTarget - this.sunset) * (1 - Math.exp(-dt * 0.5));
    if (playing && this.phase !== 'attract') this.stats.gameTime += dt;
    this.record();
  }

  flow(dt) {
    const p = this.phase;
    if (p === 'intro') {
      if (this.phaseT > 2.4) { this.phase = 'check'; this.phaseT = 0; this.checkPhase = 'setup'; }
      return this.flowCheck(dt);
    }
    if (p === 'check' || p === 'attract') {
      if (!this.live) this.flowCheck(dt);
      if (p === 'attract' && this.phaseLiveT !== undefined) {
        // attract mode just keeps playing
      }
      return;
    }
    if (p === 'score') {
      if (this.phaseT > this.scoreDur) {
        if (this.wantReplay) { this.startReplay(); this.wantReplay = false; return; }
        this.afterScore();
      }
      return;
    }
    if (p === 'turnover') {
      if (this.phaseT > 1.1) this.setupCheck(this.pendingOffense, false);
      return;
    }
    if (p === 'over') {
      this.gameOverT += dt;
    }
  }

  flowCheck(dt) {
    const o = this.offense, d = this.defense, b = this.ball;
    if (this.checkPhase === 'setup') {
      const ready = (o.state !== 'walk' || o.pos.distanceTo(o.walkTo) < 0.25) && (d.state !== 'walk' || d.pos.distanceTo(d.walkTo) < 0.25);
      if (ready && o.state === 'walk') { o.setState('check'); }
      if (ready && d.state === 'walk') { d.setState('check'); }
      this.checkT -= dt;
      if ((ready && this.checkT <= 0) || this.checkT < -2.5) {
        if (o.state === 'walk') o.setState('check');
        if (d.state === 'walk') d.setState('check');
        if (this.phase !== 'intro') { this.checkPhase = 'pass'; this.passT = 0; this.doCheckPass(); }
      }
    } else if (this.checkPhase === 'pass') {
      // a check pass that gets away is simply handed over
      this.passT += dt;
      if (this.passT > 1.1 && b.state !== 'held') { b.passTo = o; this.grab(o); }
    }
  }

  goLive() {
    this.live = true;
    for (const q of this.athletes) if (q.state === 'check' || q.state === 'walk') q.setState('move');
    if (this.phase === 'check') this.phase = 'live';
    this.phaseT = 0;
    this.emit('live', {});
  }

  afterScore() {
    const loser = this.other(this.lastScore.a);
    if (this.score[0] >= WIN_SCORE || this.score[1] >= WIN_SCORE) return this.endGame();
    this.phase = this.attract ? 'attract' : 'check';
    this.setupCheck(loser, false);
  }

  endGame() {
    const win = this.score[0] > this.score[1];
    this.phase = 'over';
    this.phaseT = 0;
    this.live = false;
    this.result = { win, score: this.score.slice(), opp: this.athletes[1].key };
    for (const a of this.athletes) a.setState(a === (win ? this.player : this.opp) ? 'celebrate' : 'sad');
    (win ? this.player : this.opp).celebrate = 'celebrate';
    this.emit('over', this.result);
  }

  turnover(kind) {
    if (!this.live) return;
    this.live = false;
    this.stats.turnovers++;
    this.pendingOffense = this.defense;
    this.phase = this.attract ? 'attract' : 'turnover';
    this.phaseT = 0;
    this.emit('turnover', { kind, a: this.offense });
    if (this.attract) this.setupCheck(this.defense, false);
  }

  // ------------------------------------------------------------------ physics of people
  separate() {
    const [a, b] = this.athletes;
    if (a.air && b.air) return;
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
    const d = Math.hypot(dx, dz);
    const m = a.radius + b.radius;
    if (d < m && d > 1e-5) {
      const push = (m - d);
      // the ball handler leans into contact: a heavy body moves the defender
      const ma = a.def.mass * (a.hasBall ? 1.25 : 1), mb = b.def.mass * (b.hasBall ? 1.25 : 1);
      const wa = mb / (ma + mb);
      const nx = dx / d, nz = dz / d;
      a.pos.x -= nx * push * wa; a.pos.z -= nz * push * wa;
      b.pos.x += nx * push * (1 - wa); b.pos.z += nz * push * (1 - wa);
      // bump velocities
      const rv = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
      if (rv < 0) {
        a.vel.x += nx * rv * wa; a.vel.z += nz * rv * wa;
        b.vel.x -= nx * rv * (1 - wa); b.vel.z -= nz * rv * (1 - wa);
      }
    }
  }

  bodies() {
    if (!this._bodies) this._bodies = this.athletes.map(() => ({ x: 0, z: 0, lo: 0, hi: 0, r: 0.2, vx: 0, vz: 0, ath: null }));
    for (let i = 0; i < 2; i++) {
      const a = this.athletes[i], B = this._bodies[i], P = a.animator.pose;
      B.ath = a;
      B.x = P.p[2].x; B.z = P.p[2].z;
      B.lo = P.p[0].y - 0.25; B.hi = P.p[3].y;
      B.r = 0.16 * Math.sqrt(a.def.mass);
      B.vx = a.vel.x; B.vz = a.vel.z;
      // the shooter's own release should not hit their head
      if (this.ball.shooter === a && this.ball.flightT < 0.5) B.hi = B.lo;
    }
    return this._bodies;
  }

  // ------------------------------------------------------------------ shots
  shoot(a, shot, forced) {
    const b = this.ball;
    const d = this.other(a);
    const rig = a.rig;
    const from = _p1.copy(b.pos);
    const dRim = Math.hypot(a.pos.x - RIM.x, a.pos.z - RIM.z);
    const two = shot.kind === 'jumper' && beyondArc(shot.from ? shot.from.x : a.pos.x, shot.from ? shot.from.z : a.pos.z);
    shot.value = two ? 2 : 1;
    // contest: how close the defender is, in front, hands up
    const ddx = d.pos.x - a.pos.x, ddz = d.pos.z - a.pos.z;
    const dd = Math.hypot(ddx, ddz);
    _v.set(RIM.x - a.pos.x, 0, RIM.z - a.pos.z).normalize();
    const front = dd > 0.01 ? (ddx * _v.x + ddz * _v.z) / dd : 0;
    let contest = 0;
    if (dd < 2.0 && front > -0.2 && d.state !== 'fall') {
      contest = (2.0 - dd) / 2.0;
      contest *= d.air ? 1.35 : (d.anim.armMode === 'defense' ? 0.75 : 0.55);
      contest *= 0.85 + 0.25 * d.def.reach;
    }
    contest = clamp(contest, 0, 1);
    let e, rating = 'good';
    const skill = a.def.shoot * (a.heated > 0 ? 1.12 : 1);
    if (shot.kind === 'jumper') {
      const W = 0.05 * (a.heated > 0 ? 1.6 : 1) * (a.def.shoot > 1.05 ? 1.1 : 1);
      const err = shot.early ? -0.2 : shot.err;
      const ae = Math.abs(err);
      let q = ae <= W ? 1 : Math.max(0, 1 - (ae - W) / 0.17);
      if (ae <= W) rating = 'pure'; else if (q > 0.55) rating = 'good'; else rating = err < 0 ? 'early' : 'late';
      if (forced) { q = 0; rating = 'late'; }
      shot.perfect = rating === 'pure';
      const moving = Math.min(1, Math.hypot(a.vel.x, a.vel.z) / 3);
      e = (1 - q) * 0.36 + contest * 0.3 + dRim * 0.007 + moving * 0.03;
      if (rating === 'pure') e = 0.014 + contest * 0.18;
      e /= skill;
    } else {
      e = 0.03 + contest * 0.32;
      e /= Math.sqrt(skill);
      rating = 'layup';
    }
    shot.rating = rating;
    shot.contest = contest;
    // where the ball will cross the rim plane
    _v.set(RIM.x - from.x, 0, RIM.z - from.z);
    const horiz = _v.length();
    _v.normalize();
    _w.set(-_v.z, 0, _v.x);
    const depth = this.rng.gauss() * e + 0.012;
    const lat = this.rng.gauss() * e * 0.55;
    _u.set(RIM.x + _v.x * depth + _w.x * lat, RIM.y + 0.01, RIM.z + _v.z * depth + _w.z * lat);
    if (shot.kind === 'layup' || from.y < RIM.y - 0.2) apexLaunch(_p2, from, _u, 0.32 + horiz * 0.12);
    else solveLaunch(_p2, from, _u, horiz < 2.5 ? 0.98 : 0.86);
    // backspin about the sideways axis
    b.release(_p2, _w.multiplyScalar(-14));
    b.shooter = a;
    b.shot = shot;
    b.lastTouch = a;
    a.stats.fga++;
    this.stats.shots++;
    if (shot.perfect) this.stats.pure++;
    this.emit('shot', { a, shot, rating, contest });
  }

  slam(a, shot) {
    const b = this.ball;
    const from = b.pos;
    // ball goes down through the hoop hard
    // the body decides it: close enough and high enough, the hand puts it through
    const near = Math.hypot(a.pos.x - RIM.x, a.pos.z - RIM.z);
    const high = a.y + a.rig.reach + 0.12;
    if (near < 1.1 && high > RIM.y) {
      b.pos.set(lerp(from.x, RIM.x, 0.75), Math.max(from.y, RIM.y + 0.16), lerp(from.z, RIM.z, 0.75));
      _v.set(RIM.x - b.pos.x, RIM.y - 0.4 - b.pos.y, RIM.z - b.pos.z).normalize().multiplyScalar(7.5);
    } else {
      // came up short: it rattles off the front of the rim
      _v.set(RIM.x - from.x, 1.0, RIM.z - from.z).normalize().multiplyScalar(4.5);
      shot.noHang = true;
    }
    b.release(_v, _u.set(-_v.z * 20, 0, _v.x * 20));
    b.shooter = a;
    shot.value = 1;
    b.shot = shot;
    b.lastTouch = a;
    a.stats.fga++;
    this.stats.shots++;
    const d = this.other(a);
    shot.poster = d.pos.distanceTo(a.pos) < 1.6 && d.air;
    this.hitPause = 0.11;
    this.emit('slam', { a, shot });
  }

  onBallEvent(e) {
    const b = this.ball;
    if (e.type === 'score') {
      const s = b.shot;
      const shooter = b.shooter;
      if (!shooter || !s || (!this.live && this.phase !== 'attract')) { this.emit('score_dead', {}); return; }
      if (shooter !== this.offense) return;
      if (this.needClear) {
        this.emit('noclear', { a: shooter });
        this.live = false;
        this.pendingOffense = this.defense;
        this.phase = this.attract ? 'attract' : 'turnover';
        this.phaseT = 0;
        if (this.attract) this.setupCheck(this.defense, false);
        return;
      }
      this.scoreBasket(shooter, s, e.clean);
      return;
    }
    if (e.type === 'rim' || e.type === 'board' || e.type === 'bounce') b.touchedAny = true;
    if (e.type === 'rim' || e.type === 'board') {
      if (b.shooter && this.live) this.shotClock = SHOT_CLOCK;
    }
    this.emit('ball', e);
  }

  scoreBasket(a, s, clean) {
    const i = a.id;
    const pts = s.value || 1;
    this.score[i] += pts;
    a.stats.pts += pts; a.stats.fgm++;
    if (pts === 2) a.stats.twos++;
    if (s.perfect) a.stats.pure++;   // pure releases that went in
    this.stats.makes++;
    const d = this.other(a);
    // runs
    this.stats.run[i] += pts; this.stats.run[1 - i] = 0;
    if (i === 0) this.stats.longestRun = Math.max(this.stats.longestRun, this.stats.run[0]);
    // heat
    let gain = pts === 2 ? 0.24 : 0.12;
    if (s.kind === 'dunk') { gain = 0.3; a.stats.dunks++; this.stats.dunks++; this.dunksThisGame++; }
    if (s.perfect) gain += 0.08;
    if (clean && s.kind === 'jumper') gain += 0.04;
    this.addHeat(a, gain);
    d.heat = Math.max(0, d.heat - 0.4);
    if (d.heated > 0) { d.heated -= 9; if (d.heated <= 0) { d.heated = 0; d.heat = 0.25; this.emit('cool', d); } }
    this.live = false;
    this.phase = this.attract ? 'attract' : 'score';
    this.phaseT = 0;
    this.lastScore = { a, s, pts, clean, t: this.time };
    const gamePoint = this.score[i] >= WIN_SCORE;
    this.scoreDur = gamePoint ? 1.6 : (s.kind === 'dunk' ? 1.25 : 1.15);
    // the best dunks get an instant replay
    this.wantReplay = false;
    if (s.kind === 'dunk' && !this.attract && this.replayCool <= 0) {
      const mine = a === this.player;
      if (s.poster || gamePoint || (mine && (this.dunksThisGame === 1 || a.heated > 0 || this.rng.chance(0.4)))) {
        this.wantReplay = true;
        this.replayCool = 25;
      }
    }
    if (a.state !== 'dunk') { a.setState('celebrate'); a.celebrate = a.heated > 0 || pts === 2 ? 'flex' : 'celebrate'; }
    if (d.state !== 'fall') d.setState('sad');
    this.emit('score', { a, pts, shot: s, clean, total: this.score.slice(), gamePoint });
    if (this.attract) {
      this.score = [0, 0];
      this.setupCheck(d, false);
      this.phase = 'attract';
    }
  }

  addHeat(a, g) {
    if (a.heated > 0) { a.heated = Math.min(26, a.heated + g * 8); return; }
    a.heat = Math.min(1, a.heat + g);
    if (a.heat >= 1) {
      a.heated = 22;
      a.heat = 1;
      this.emit('heated', { a });
    }
  }

  // ------------------------------------------------------------------ contact plays
  checkBlocks() {
    const b = this.ball;
    let shooter = null;
    if (b.state === 'held' && b.holder && (b.holder.state === 'shoot' || b.holder.state === 'layup' || b.holder.state === 'dunk') && b.holder.air) shooter = b.holder;
    else if (b.state === 'flight' && b.shooter && b.flightT < 0.45 && b.vel.y > -0.5 && b.pos.y < RIM.y + 0.9) shooter = b.shooter;
    if (!shooter) return;
    const d = this.other(shooter);
    if (d.state === 'fall') return;
    for (const side of [1, -1]) {
      d.animator.palm(_p1, side);
      const dist = _p1.distanceTo(b.pos);
      const reach = BALL_R + 0.1 + (d.air ? 0.04 : 0);
      if (dist < reach && (d.air || _p1.y > 2.2)) {
        // rejected
        _v.set(b.pos.x - d.pos.x, 0, b.pos.z - d.pos.z).normalize();
        const spike = this.rng.chance(0.5);
        _w.copy(_v).multiplyScalar(spike ? 4 : 6.5);
        _w.y = spike ? -3.5 : 2.5;
        _w.x += this.rng.range(-1.5, 1.5);
        if (b.holder) { b.holder.hasBall = false; if (b.holder.shot) b.holder.shot.released = true; }
        if (shooter.state === 'dunk' && shooter.shot) { shooter.shot.slammed = true; shooter.shot.noHang = true; }
        b.release(_w, _u.set(10, 4, 0));
        b.state = 'loose';
        b.shooter = null; b.shot = null;
        b.lastTouch = d;
        b.blockedFrom = shooter;
        d.stats.blocks++;
        this.stats.blocks++;
        this.addHeat(d, 0.22);
        this.hitPause = 0.08;
        this.emit('block', { a: d, victim: shooter });
        return;
      }
    }
  }

  trySteal(d) {
    const b = this.ball;
    const h = b.holder;
    if (!h || h === d || b.state !== 'held') return;
    if (h.anim.ballMode !== 'dribble' && h.state !== 'cross') return;
    d.animator.palm(_p1, d.stealSide);
    const dist = _p1.distanceTo(b.pos);
    if (dist > 0.38) return;
    d.stealDone = true;
    // exposure: ball on the defender's side of the handler, crossing, or high
    const dr = h.animator.dr;
    let p = 0.32 * (d.key === 'ace' ? 1.05 : (d.def.ai ? 0.6 + d.def.ai.steal * 0.6 : 1));
    if (h.state === 'cross') p += 0.2;
    if (h.anim.pound) p -= 0.12;
    if (dr.t > dr.down * 0.6 && dr.t < dr.T * 0.85) p += 0.12;   // ball near the floor and coming up
    p /= h.def.handle;
    if (this.rng.chance(p)) {
      _v.set(d.pos.x - h.pos.x, 0, d.pos.z - h.pos.z).normalize();
      _w.copy(_v).multiplyScalar(3.2);
      _w.x += this.rng.range(-1.2, 1.2); _w.z += this.rng.range(-1.2, 1.2);
      _w.y = 1.2;
      h.hasBall = false;
      b.release(_w, _u.set(0, 8, 0));
      b.state = 'loose';
      b.shooter = null; b.shot = null;
      b.lastTouch = d;
      h.offBalance = 0.4;
      d.stats.steals++;
      this.stats.steals++;
      this.addHeat(d, 0.2);
      this.emit('steal', { a: d, victim: h });
    } else {
      this.emit('reach', { a: d });
    }
  }

  checkAnkles(h, kind) {
    if (!this.live) return;
    const d = this.other(h);
    if (d.air || d.state === 'fall') return;
    const dist = d.pos.distanceTo(h.pos);
    if (dist > 2.1) return;
    let p = 0;
    if (kind === 'cross') {
      const md = h.crossDir;
      const dv = d.vel.x * md.x + d.vel.z * md.z;       // defender moving the same way is fine
      const wrong = -dv;                                 // moving the wrong way
      this._ankWhy = 'wrong';
      if (wrong > 3.2) p = 0.08 + (wrong - 3.2) * 0.25;
      if (d.state === 'steal' && p < 0.16) { p = 0.16; this._ankWhy = 'steal'; }
      if (d.offBalance > 0 && p < 0.22) { p = 0.22; this._ankWhy = 'offbal'; }
    } else {
      _v.set(h.pos.x - d.pos.x, 0, h.pos.z - d.pos.z).normalize();
      const closing = d.vel.x * _v.x + d.vel.z * _v.z;
      if (closing > 2.6) p = 0.1 + (closing - 2.6) * 0.15;
      if (d.state === 'steal') p = Math.max(p, 0.4);
    }
    // a broken ankle is an event, not a habit
    if (this.time - (this.lastAnkles || -99) < 25) p *= 0.08;
    const resist = d.def.ai ? d.def.ai.ankle : 0.45;
    p *= h.def.handle * (0.3 + resist * 0.8) * (h.heated > 0 ? 1.35 : 1);
    if (dist > 1.6) p *= 0.6;
    if (p > 0 && this.rng.chance(clamp(p, 0, 0.92))) {
      const md = kind === 'cross' ? h.crossDir : _v;
      // fall opposite to where they were going
      const lx = -(md.x * Math.cos(d.facing) - md.z * Math.sin(d.facing));
      d.fall(lx >= 0 ? 1 : -1);
      this.lastAnkles = this.time;
      h.stats.ankles++;
      this.stats.ankles++;
      this.addHeat(h, 0.26);
      this.hitPause = 0.07;
      this.emit('ankles', { a: h, victim: d, kind, why: this._ankWhy });
    }
  }

  checkGrabs() {
    const b = this.ball;
    if (b.state === 'held' || b.state === 'dead') return;
    const sp = b.vel.length();
    let best = null, bestD = 1e9;
    for (const a of this.athletes) {
      if (a.state === 'fall' || (a.state === 'dunk' && a.shot && a.shot.slammed)) continue;
      if (b.shooter === a && b.flightT < 0.6) continue;
      if (b.passTo && b.passTo !== a) continue;
      if (b.lastTouch === a && b.flightT < 0.25 && !b.shooter) continue;
      if (b.blockedFrom === a && b.flightT < 0.6) continue;
      // a shot in the air belongs to the rim until it touches iron or glass or falls short
      if (b.shooter && b.shooter !== a && !b.touchedAny && !(b.vel.y < 0 && b.pos.y < RIM.y - 0.45)) continue;
      const P = a.animator.pose;
      const cx = P.p[2].x, cz = P.p[2].z;
      const hd = Math.hypot(b.pos.x - cx, b.pos.z - cz);
      const top = a.rig.reach + a.y + 0.05;
      if (hd < 0.72 && b.pos.y < top && b.pos.y > 0.08 && sp < 12) {
        // goaltending zone: can't take it out of the cylinder over the rim
        if (b.pos.y > RIM.y - 0.05 && Math.hypot(b.pos.x - RIM.x, b.pos.z - RIM.z) < RIM.r + 0.15 && b.vel.y < 0) continue;
        if (hd < bestD) { bestD = hd; best = a; }
      }
    }
    if (best) this.grab(best);
  }

  grab(a) {
    const b = this.ball;
    const wasShot = !!b.shooter;
    const shooter = b.shooter;
    const fromPass = !!b.passTo;
    b.state = 'held';
    b.holder = a;
    b.passTo = null;
    b.shooter = null; b.shot = null;
    a.hasBall = true;
    a.animator.ballPos.copy(b.pos);
    a.animator.dr.active = false;
    a.animator.dr.side = -1; a.animator.dr.next = -1;
    a.anim.carrySnap = false;
    b.blockedFrom = null;
    if (a.state === 'shoot' || a.state === 'layup' || a.state === 'dunk') { a.shot = null; a.setState(a.air ? 'block' : 'move'); }
    else if (a.state !== 'move' && a.state !== 'block' && a.state !== 'check') {
      if (!a.air) a.setState('move');
    }
    if (a.state === 'block' && a.air) { /* rebound in the air, keep landing */ }
    if (fromPass) {
      // check ball caught: game on
      a.setState('move');
      this.goLive();
      this.emit('catch', { a });
      return;
    }
    const changed = a !== this.offense;
    if (changed) {
      this.offense = a;
      this.defense = this.other(a);
      this.needClear = true;
      this.shotClock = SHOT_CLOCK;
      this.emit('change', { a, rebound: wasShot });
    } else {
      if (wasShot) this.shotClock = SHOT_CLOCK;
      this.emit('board', { a, offensive: wasShot });
    }
    if (wasShot) this.emit('rebound', { a, offensive: a === shooter });
  }

  // ------------------------------------------------------------------ replays
  record() {
    const f = this.recHead * FRAME_SIZE;
    const R = this.rec;
    let k = f;
    for (const a of this.athletes) {
      const P = a.animator.pose;
      R[k++] = P.root.x; R[k++] = P.root.y; R[k++] = P.root.z;
      R.set(P.local, k); k += NB * 4;
      R[k++] = a.heated > 0 ? 1 : 0;
    }
    const b = this.ball;
    R[k++] = b.pos.x; R[k++] = b.pos.y; R[k++] = b.pos.z;
    R[k++] = b.quat.x; R[k++] = b.quat.y; R[k++] = b.quat.z; R[k++] = b.quat.w;
    R.set(b.net.p, k);
    this.recHead = (this.recHead + 1) % REPLAY_FRAMES;
    this.recCount = Math.min(REPLAY_FRAMES, this.recCount + 1);
  }

  startReplay() {
    // the slam happened scoreDur seconds (plus a little) ago
    const back = Math.round((this.phaseT + 1.45) * 60);
    const after = Math.round((this.phaseT - 0.55) * 60);
    const startAgo = Math.min(this.recCount - 1, back);
    this.replay = {
      start: (this.recHead - startAgo + REPLAY_FRAMES) % REPLAY_FRAMES,
      len: Math.max(30, startAgo - Math.max(0, startAgo - (back - after))),
      pos: 0, t: 0, slamAt: Math.round(1.45 * 60), a: this.lastScore.a, frameIdx: 0,
    };
    this.replay.len = Math.min(startAgo, Math.round(2.4 * 60));
    this.phase = 'replay';
    this.phaseT = 0;
    this.emit('replay', { a: this.lastScore.a });
  }

  tickReplay(dt) {
    const r = this.replay;
    r.t += dt;
    // real speed into the slam, slow through it, back to speed
    const f = r.pos;
    const slow = Math.abs(f - r.slamAt) < 22 ? 0.22 : (Math.abs(f - r.slamAt) < 40 ? 0.5 : 1);
    r.pos += 60 * dt * slow;
    r.frameIdx = (r.start + Math.min(r.len - 1, Math.floor(r.pos))) % REPLAY_FRAMES;
    r.frac = r.pos - Math.floor(r.pos);
    if (r.pos >= r.len - 1 || r.skip) {
      this.replay = null;
      this.emit('replayEnd', {});
      this.phase = 'score';
      this.phaseT = 0;
      this.afterScore();
    }
  }

  frameAt(idx) { return idx * FRAME_SIZE; }
  get frameSize() { return FRAME_SIZE; }
}
const _qtmp = new THREE.Quaternion();
