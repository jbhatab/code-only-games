// The simulation root. Runs in fixed 1/60 s ticks, never draws. Everything the eyes and ears need comes out as events.

import { World, LAYOUTS } from './world.js';
import { Player } from './player.js';
import { Enemies } from './enemies.js';
import { Projectiles, Pickups } from './projectiles.js';
import { Arsenal, WEAPONS } from './weapons.js';
import { Director, WAVES } from './waves.js';
import { Boss } from './boss.js';
import { Bot } from './bot.js';
import { safeStorageGet, safeStorageSet, clamp } from '../core/util.js';

const DIR = [0, 0, 0];

export class Game {
  constructor(input) {
    this.input = input;
    this.world = new World();
    this.player = new Player();
    this.enemies = new Enemies(this);
    this.projectiles = new Projectiles(this);
    this.pickups = new Pickups(this);
    this.arsenal = new Arsenal(this);
    this.director = new Director(this);
    this.bossCtl = new Boss(this);
    this.boss = null;
    this.bot = new Bot(this);
    this.tmpHit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };
    this.tmpPart = { e: null, part: -1, t: 0 };
    this.cand = { e: null, part: -1, x: 0, y: 0, z: 0, ang: 0 };
    this.events = [];
    for (let i = 0; i < 600; i++) this.events.push({ type: '', x: 0, y: 0, z: 0, a: 0, b: 0, c: 0, ref: null, i: 0 });
    this.nev = 0;
    this.listeners = [];
    this.phase = 'title'; this.time = 0; this.playTime = 0; this.overT = 0;
    this.best = +safeStorageGet('coldcrucible.best', 0) || 0;
    this.tickCount = 0;
    this.resetRun();
  }

  resetRun() {
    this.world.setLayoutNow(0);
    this.world.puddles.length = 0;
    this.player.reset(0, 0, 13.5, 0);
    this.enemies.reset(); this.projectiles.reset(); this.pickups.reset(); this.arsenal.reset(); this.director.reset();
    this.bossCtl.reset(); this.boss = null;
    this.score = 0; this.combo = 1; this.comboT = 0; this.result = null; this.playTime = 0; this.overT = 0;
    this.hitstop = 0; this.shake = 0;
    this.stats = { kills: 0, dmg: 0, parts: 0, shots: 0, hits: 0, taken: 0, maxTemp: 0, pickups: 0, byType: {} };
  }

  emit(type, x, y, z, a, b, c, ref, i) {
    if (this.nev >= this.events.length) return;
    const e = this.events[this.nev++];
    e.type = type; e.x = x; e.y = y; e.z = z; e.a = a; e.b = b; e.c = c; e.ref = ref; e.i = i === undefined ? -1 : i;
  }

  startRun() {
    this.resetRun();
    this.phase = 'play';
    this.director.begin();
    this.emit('start', 0, 0, 0, 0, 0, 0, null);
  }

  tick(dt) {
    this.nev = 0;
    this.tickCount++;
    const inp = this.input;
    if (this.bot.on && this.phase === 'play') this.bot.update(dt);
    this.world.tick(dt);
    if (this.phase === 'play') {
      this.playTime += dt;
      this.player.update(inp, dt, this);
      this.arsenal.update(inp, dt, this);
      if (this.hitstop > 0) this.hitstop -= dt;
      else {
        this.enemies.update(dt);
        this.projectiles.update(dt);
      }
      this.pickups.update(dt);
      this.director.update(dt);
      if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.combo = 1; }
      this.stats.maxTemp = Math.max(this.stats.maxTemp, this.player.temp);
    } else if (this.phase === 'over') {
      this.overT += dt;
      this.enemies.update(dt);
      this.projectiles.update(dt);
    } else {
      // title: the hall idles
      this.player.yaw += dt * 0.0;
    }
    inp.consumeEdges();
    for (const l of this.listeners) l.tick(dt, this);
    this.time += dt;
  }

  // ---------- combat ----------
  aimDir(spread, out) {
    const p = this.player, a = this.arsenal;
    const yaw = p.yaw + a.punchY * 0.02, pitch = p.pitch + a.punchP * 0.02;
    let dx = -Math.sin(yaw) * Math.cos(pitch), dy = Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch);
    if (spread > 0) {
      // random point in a cone
      const r = spread * Math.sqrt(Math.random()), th = Math.random() * Math.PI * 2;
      const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right
      // up = right x forward
      const ux = rz * dy - 0 * dz, uy = 0 * dx - rx * dz, uz = rx * dy - rz * dx;
      const ul = Math.hypot(ux, uy, uz) || 1;
      const cx = Math.cos(th) * r, cy = Math.sin(th) * r;
      dx += rx * cx + ux / ul * cy; dy += uy / ul * cy; dz += rz * cx + uz / ul * cy;
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    }
    out[0] = dx; out[1] = dy; out[2] = dz;
    return out;
  }

  // Fire one hitscan ray from the eye. weapon: 0 rivet, 1 cannon, 2 lance.
  fireRay(weapon, dmg, spread, _n, assistC, pierce, pellet) {
    const p = this.player;
    const ox = p.x, oy = p.y + p.eye, oz = p.z;
    this.aimDir(spread, DIR);
    // bullet magnetism for touch assist: bend toward the candidate inside a small cone
    if (assistC && assistC.e && assistC.e.alive) {
      let tx = assistC.x - ox, ty = assistC.y - oy, tz = assistC.z - oz;
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const k = weapon === 1 ? 0.55 : 0.85;
      DIR[0] += (tx - DIR[0]) * k; DIR[1] += (ty - DIR[1]) * k; DIR[2] += (tz - DIR[2]) * k;
      const l = Math.hypot(DIR[0], DIR[1], DIR[2]); DIR[0] /= l; DIR[1] /= l; DIR[2] /= l;
      if (weapon !== 1 && spread > 0) {
        // keep a little of the natural spread
        DIR[0] += (Math.random() - 0.5) * spread * 0.6; DIR[1] += (Math.random() - 0.5) * spread * 0.6; DIR[2] += (Math.random() - 0.5) * spread * 0.6;
        const l2 = Math.hypot(DIR[0], DIR[1], DIR[2]); DIR[0] /= l2; DIR[1] /= l2; DIR[2] /= l2;
      }
    }
    const dx = DIR[0], dy = DIR[1], dz = DIR[2];
    const w = WEAPONS[weapon];
    const hit = this.tmpHit;
    let wallT = w.range, wallHit = false;
    if (this.world.raycast(ox, oy, oz, dx, dy, dz, w.range, hit)) { wallT = hit.t; wallHit = true; }
    const wnx = hit.nx, wny = hit.ny, wnz = hit.nz, wbox = hit.box;
    this.stats.shots++;
    let endT = wallT;
    if (!pierce) {
      const ph = this.tmpPart;
      if (this.enemies.rayParts(ox, oy, oz, dx, dy, dz, wallT, ph)) {
        endT = ph.t;
        const hx = ox + dx * ph.t, hy = oy + dy * ph.t, hz = oz + dz * ph.t;
        this.hitPart(ph.e, ph.part, dmg, hx, hy, hz, dx, dy, dz, weapon);
        wallHit = false;
      }
    } else {
      // pierce: hit every machine along the line once
      let from = 0, n = 0;
      const ph = this.tmpPart;
      const seen = this._seen || (this._seen = []);
      seen.length = 0;
      while (n < 8) {
        // walk the ray, skipping machines already hit
        let found = false;
        if (this.enemies.rayParts(ox + dx * from, oy + dy * from, oz + dz * from, dx, dy, dz, wallT - from, ph)) {
          if (seen.indexOf(ph.e) < 0) {
            const t = from + ph.t;
            seen.push(ph.e);
            this.hitPart(ph.e, ph.part, dmg * (n === 0 ? 1 : 0.85), ox + dx * t, oy + dy * t, oz + dz * t, dx, dy, dz, weapon);
            from = t + 0.05; found = true; n++;
          } else { from += ph.t + 0.3; found = true; }
        }
        if (!found) break;
      }
    }
    if (wallHit) {
      this.emit('impact', ox + dx * wallT, oy + dy * wallT, oz + dz * wallT, wnx, wny, wnz, wbox, weapon);
    }
    this.emit('tracer', ox + dx * endT, oy + dy * endT, oz + dz * endT, dx, dy, dz, null, weapon * 100 + (pellet || 0));
  }

  hitPart(e, part, dmg, hx, hy, hz, dx, dy, dz, weapon) {
    this.stats.hits++;
    const pd = e.T.parts[part];
    const weak = pd.mult > 1.5 && pd.group === 'core';
    const died = this.enemies.damage(e, part, dmg, hx, hy, hz, dx, dy, dz, weapon);
    // knockback from the cannon
    if (weapon === 1 && !e.T.boss) {
      const m = e.typeName === 'smelter' ? 0.05 : e.typeName === 'tick' ? 1 : 0.4;
      e.vx += dx * 3.2 * m; e.vz += dz * 3.2 * m;
      if (e.typeName === 'tick') e.stunT = 0.25;
    }
    this.emit('hit', hx, hy, hz, -dx, -dy, -dz, e, part);
    if (weak) this.emit('crit', hx, hy, hz, 0, 0, 0, e, part);
    if (died) this.emit('killhit', hx, hy, hz, dx, dy, dz, e, weapon);
  }

  // the machine part nearest to the reticle inside a cone (radians), within range, in sight
  assistCandidate(p, cone, range) {
    const ox = p.x, oy = p.y + p.eye, oz = p.z;
    const fx = -Math.sin(p.yaw) * Math.cos(p.pitch), fy = Math.sin(p.pitch), fz = -Math.cos(p.yaw) * Math.cos(p.pitch);
    let best = null, bestAng = 1e9, bx = 0, by = 0, bz = 0, bp = -1;
    let second = null, s2 = 1e9, sx = 0, sy = 0, sz = 0, sp = -1;
    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      for (let i = 0; i < e.n; i++) {
        if (!e.attached[i]) continue;
        const pd = e.T.parts[i];
        if (pd.group !== 'core' && !e.T.boss) continue;
        if (e.T.boss && !pd.target) continue;
        let cx = e.pc[i * 3], cy = e.pc[i * 3 + 1], cz = e.pc[i * 3 + 2];
        const tx = cx - ox, ty = cy - oy, tz = cz - oz;
        const d = Math.hypot(tx, ty, tz);
        if (d > range || d < 0.3) continue;
        const dot = (tx * fx + ty * fy + tz * fz) / d;
        const ang = Math.acos(clamp(dot, -1, 1)) - Math.atan(pd.r / d);
        if (ang > cone) continue;
        const score = ang + (pd.mult > 1.5 ? -0.01 : 0);
        if (score < bestAng) {
          second = best; s2 = bestAng; sx = bx; sy = by; sz = bz; sp = bp;
          best = e; bestAng = score; bx = cx; by = cy; bz = cz; bp = i;
        } else if (score < s2) { second = e; s2 = score; sx = cx; sy = cy; sz = cz; sp = i; }
      }
    }
    const c = this.cand;
    if (best && this.world.los(ox, oy, oz, bx, by, bz)) { c.e = best; c.part = bp; c.x = bx; c.y = by; c.z = bz; c.ang = bestAng; return c; }
    if (second && this.world.los(ox, oy, oz, sx, sy, sz)) { c.e = second; c.part = sp; c.x = sx; c.y = sy; c.z = sz; c.ang = s2; return c; }
    return null;
  }

  hurtPlayer(dmg, sx, sy, sz, kind, ignoreDodge) {
    const p = this.player;
    if (!p.alive || this.phase !== 'play') return;
    if (p.invuln > 0 && !ignoreDodge) { this.emit('dodge', sx, sy, sz, 0, 0, 0, null); return; }
    // later waves hit harder
    if (kind !== 'slag') dmg *= 1 + Math.max(0, this.director.wave) * 0.15;
    p.temp += dmg; p.hurtT = 0;
    this.stats.taken += dmg;
    this.emit('hurt', sx, sy, sz, dmg, 0, 0, null);
    this.shake = Math.min(1, this.shake + dmg / 25);
    if (p.temp >= 100) {
      p.temp = 100; p.alive = false;
      this.endRun('lose');
    }
  }

  onKill(e, src) {
    this.stats.kills++;
    this.stats.byType[e.typeName] = (this.stats.byType[e.typeName] || 0) + 1;
    this.combo = this.comboT > 0 ? Math.min(5, this.combo + 1) : 1;
    this.comboT = 2.6;
    const pts = e.T.score * this.combo;
    this.score += pts;
    this.emit('kill', e.x, e.cy, e.z, pts, this.combo, 0, e);
    if (e.T.boss) return;
    this.hitstop = Math.max(this.hitstop, e.typeName === 'smelter' || e.typeName === 'lancer' ? 0.07 : 0.035);
    // drops
    const r = Math.random();
    const heat = this.player.temp / 100;
    const coolChance = e.T.drop * (0.5 + heat);
    if (r < coolChance) this.pickups.spawn('cool', e.x, e.cy, e.z);
    if (Math.random() < e.T.drop * 0.8 && this.arsenal.needsAmmo()) this.pickups.spawn('ammo', e.x, e.cy, e.z);
    if (e.typeName === 'smelter') this.pickups.spawn('cool', e.x, e.cy, e.z);
  }

  collect(pk) {
    this.stats.pickups++;
    if (pk.kind === 'cool') this.player.temp = Math.max(0, this.player.temp - 24);
    else this.arsenal.addAmmo();
    this.emit('pickup', pk.x, pk.y, pk.z, pk.kind === 'cool' ? 0 : 1, 0, 0, null);
  }

  onWaveClear(i) {
    this.score += 500 * (i + 1);
    this.player.temp = Math.max(0, this.player.temp - 30);
    const ar = this.arsenal;
    ar.st[0].reserve = Math.min(WEAPONS[0].maxReserve, ar.st[0].reserve + 60);
    ar.st[1].reserve = Math.min(WEAPONS[1].maxReserve, ar.st[1].reserve + 10);
    this.emit('clear', 0, 0, 0, i, 0, 0, null);
  }

  startBoss() {
    this.boss = this.bossCtl.spawn();
  }

  endRun(result) {
    if (this.phase !== 'play') return;
    this.result = result; this.phase = 'over'; this.overT = 0;
    if (result === 'win') this.score += Math.max(0, Math.round(3000 - this.playTime * 5)) + Math.round((100 - this.player.temp) * 20);
    if (this.score > this.best) { this.best = this.score; safeStorageSet('coldcrucible.best', this.best); this.newBest = true; } else this.newBest = false;
    this.emit('over', 0, 0, 0, result === 'win' ? 1 : 0, 0, 0, null);
  }

  stateJSON() {
    const p = this.player, a = this.arsenal, s = a.st[a.cur];
    const d = this.director;
    return {
      phase: this.phase, time: +this.time.toFixed(2), playTime: +this.playTime.toFixed(2), score: this.score, best: this.best,
      over: this.phase === 'over', result: this.result,
      wave: d.wave + 1, waveState: d.state, layout: LAYOUTS[this.world.layoutTo].name, remaining: d.remaining,
      temp: +p.temp.toFixed(1), alive: p.alive, pos: [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)],
      weapon: WEAPONS[a.cur].key, ammo: s.ammo, reserve: s.reserve, heat: +s.heat.toFixed(2),
      enemies: this.enemies.count, kills: this.stats.kills, parts: this.stats.parts, combo: this.combo,
      accuracy: this.stats.shots ? +(this.stats.hits / this.stats.shots).toFixed(2) : 0,
      taken: Math.round(this.stats.taken), maxTemp: Math.round(this.stats.maxTemp), pickups: this.stats.pickups,
      boss: this.boss ? { hp: Math.round(this.boss.hp), vents: this.bossCtl.ventsLeft(), phase: this.bossCtl.phase } : null,
      bot: this.bot.on,
    };
  }
}
