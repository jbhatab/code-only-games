// The combat rules. Pure logic: no drawing, no timing. Every change pushes a small event into this.fx
// so the presentation can show it. The game controller decides when each step happens.

import { CARDS, cardStats } from '../data/cards.js';
import { ENEMIES } from '../data/enemies.js';
import { blendOf } from '../data/colors.js';

const COLOR_KEYS = ['R', 'C', 'A', 'V'];

export class Combat {
  constructor(run, enemyIds, rng, opts = {}) {
    this.run = run;
    this.rng = rng;
    this.fx = [];
    this.noDraw = false; // set on clones the bot uses for planning
    const p = (this.player = {
      hp: run.hp, maxHp: run.maxHp, ward: 0, light: 3, maxLight: 3,
      temper: 0, thorns: 0, dim: 0, crack: 0, ivy: 0, soot: 0, shade: 0, powers: {},
    });
    this.enemies = [];
    for (const id of enemyIds) this.addEnemy(id);
    this.drawPile = rng.shuffle(run.deck.map((c) => ({ uid: c.uid, id: c.id, up: c.up })));
    this.hand = [];
    this.discard = [];
    this.shattered = [];
    this.window = [];
    this.turn = 0;
    this.panesTotal = 0;
    this.cobaltThisTurn = 0;
    this.blendsThisTurn = 0;
    this.deepenNext = false;
    this.leaf = false;
    this.marked = 0;
    this.over = false;
    this.won = false;
    this.lost = false;
    this.stats = { dealt: 0, taken: 0, blends: 0, deepens: 0, radiances: 0, played: 0 };
    this.elite = opts.elite || false;
    this.boss = opts.boss || false;
  }

  has(relic) { return this.run.relics.includes(relic); }

  addEnemy(id) {
    const def = ENEMIES[id];
    // deeper in the cathedral the glass is thicker and hits harder
    const floor = this.run.floor || 1;
    const hpMul = def.boss ? 1 : 1 + 0.06 * Math.max(0, floor - 1);
    const hp = Math.round(this.rng.int(def.hp[0], def.hp[1]) * hpMul);
    const e = {
      id, def, slot: this.enemies.length, hp, maxHp: hp, ward: 0, alive: true,
      temper: 0, thorns: def.thorns || 0, dim: 0, crack: 0, ivy: 0, grow: 0,
      intent: null, history: [], moveCount: 0, flags: {}, iris: null, uid: (Combat.euid = (Combat.euid || 0) + 1),
      bonus: def.boss || def.id === 'petal' ? 0 : floor >= 7 ? 2 : floor >= 4 ? 1 : 0,
    };
    this.enemies.push(e);
    return e;
  }

  // ---------------- setup and turn flow ----------------
  start() {
    const p = this.player;
    if (this.has('spool')) this.gainWard(8);
    if (this.has('diamond')) p.temper += 1;
    for (const e of this.enemies) this.chooseIntent(e, true);
    this.startPlayerTurn();
  }

  slotsNeeded() { return this.has('prism') ? 4 : 5; }

  startPlayerTurn() {
    const p = this.player;
    this.turn++;
    if (!p.powers.vigil) p.ward = this.has('bead') ? Math.min(p.ward, 6) : 0;
    p.light = p.maxLight + (this.turn === 1 && this.has('sundial') ? 1 : 0);
    this.cobaltThisTurn = 0;
    this.blendsThisTurn = 0;
    this.deepenNext = false;
    this.leaf = false;
    if (p.ivy > 0) {
      this.damagePlayer(p.ivy, { kind: 'ivy', pierce: true });
      p.ivy--;
      if (this.over) return;
    }
    if (p.powers.wild) for (const e of this.alive()) this.applyIvy(e, p.powers.wild, true);
    for (const e of this.enemies) if (e.def.boss && e.alive) this.rollIris(e);
    this.drawCards(5 + (p.powers.lantern || 0));
    this.fx.push({ t: 'turn', who: 'p', turn: this.turn });
    this.fixMark();
  }

  rollIris(e) {
    const opts = COLOR_KEYS.filter((k) => k !== e.iris);
    e.iris = this.rng.pick(opts);
    this.fx.push({ t: 'iris', idx: e.slot, color: e.iris });
  }

  endPlayerTurn() {
    const p = this.player;
    if (p.powers.bastion && this.cobaltThisTurn > 0) this.gainWard(p.powers.bastion * this.cobaltThisTurn);
    for (const c of this.hand) { this.discard.push(c); this.fx.push({ t: 'discard', uid: c.uid }); }
    this.hand.length = 0;
    // the window keeps its panes from turn to turn; only Radiance (or Eclipse) clears it
    if (p.dim > 0) p.dim--;
    if (p.crack > 0) p.crack--;
    p.soot = 0;
    p.shade = 0;
    this.fx.push({ t: 'turn', who: 'e' });
  }

  // One enemy takes its turn. Returns false if it could not act.
  enemyTurn(i) {
    const e = this.enemies[i];
    if (!e || !e.alive || this.over) return false;
    e.ward = 0;
    if (e.ivy > 0) {
      this.damageEnemy(e, e.ivy, { kind: 'ivy', pierce: true });
      e.ivy--;
      if (!e.alive || this.over) return true;
    }
    this.act(e);
    if (e.dim > 0) e.dim--;
    if (e.crack > 0) e.crack--;
    return true;
  }

  endEnemyPhase() {
    if (this.over) return;
    for (const e of this.enemies) if (e.alive) this.chooseIntent(e);
    this.startPlayerTurn();
  }

  chooseIntent(e, first) {
    const def = e.def;
    e.intent = first && def.first ? def.first : def.ai(e, this, this.rng);
  }

  act(e) {
    const m = e.def.moves[e.intent];
    const p = this.player;
    this.fx.push({ t: 'enemyAct', idx: e.slot, move: e.intent, attack: !!m.dmg });
    if (m.ward) { e.ward += m.ward; this.fx.push({ t: 'ward', who: 'e', idx: e.slot, amount: m.ward, ward: e.ward }); }
    if (m.dmg) {
      const base = m.dmg + (m.grows ? e.grow : 0) + (e.bonus || 0);
      const hits = m.hits || 1;
      for (let h = 0; h < hits && !this.over && e.alive; h++) this.enemyHit(e, base);
    }
    if (m.grows) e.grow += m.grows;
    if (m.temper) { e.temper += m.temper; this.fx.push({ t: 'status', who: 'e', idx: e.slot, key: 'temper', amount: m.temper }); }
    if (m.allyTemper) {
      for (const o of this.alive()) if (o !== e) { o.temper += m.allyTemper; this.fx.push({ t: 'status', who: 'e', idx: o.slot, key: 'temper', amount: m.allyTemper }); }
    }
    if (m.heal) {
      let best = null;
      for (const o of this.alive()) if (o !== e && (!best || o.hp / o.maxHp < best.hp / best.maxHp)) best = o;
      if (best) { const h = Math.min(m.heal, best.maxHp - best.hp); best.hp += h; this.fx.push({ t: 'heal', who: 'e', idx: best.slot, amount: h, hp: best.hp, from: e.slot }); }
    }
    if (m.dim) { p.dim += m.dim; this.fx.push({ t: 'status', who: 'p', key: 'dim', amount: m.dim }); }
    if (m.crack) { p.crack += m.crack; this.fx.push({ t: 'status', who: 'p', key: 'crack', amount: m.crack }); }
    if (m.ivy) { p.ivy += m.ivy; this.fx.push({ t: 'status', who: 'p', key: 'ivy', amount: m.ivy }); }
    if (m.soot) { p.soot = Math.max(p.soot, m.soot); this.fx.push({ t: 'status', who: 'p', key: 'soot', amount: m.soot }); }
    if (m.shade) { p.shade = 1; this.fx.push({ t: 'status', who: 'p', key: 'shade', amount: 1 }); }
    if (m.sootCards) {
      for (let k = 0; k < m.sootCards; k++) {
        const inst = { uid: this.run.nextUid(), id: 's_soot', up: false, temp: true };
        this.discard.push(inst);
        this.fx.push({ t: 'sootCard', uid: inst.uid });
      }
    }
    if (m.summon) {
      for (const id of m.summon) {
        if (this.enemies.filter((o) => o.alive).length >= 4) break;
        // reuse a dead slot if one exists, so positions stay tidy
        const ne = this.addEnemy(id);
        this.chooseIntent(ne, true);
        this.fx.push({ t: 'summon', idx: ne.slot, from: e.slot });
      }
    }
    e.history.push(e.intent);
    e.moveCount++;
  }

  enemyHit(e, base) {
    const p = this.player;
    let amt = base + e.temper;
    if (e.dim > 0) amt *= 0.75;
    if (p.crack > 0) amt *= 1.5;
    amt = Math.max(0, Math.floor(amt));
    this.damagePlayer(amt, { kind: 'attack', from: e.slot });
    if (p.thorns > 0 && e.alive && !this.over) this.damageEnemy(e, p.thorns, { kind: 'thorns', pierce: false });
  }

  // Displayed intent numbers for the HUD.
  intentInfo(e) {
    const m = e.def.moves[e.intent];
    if (!m) return null;
    const info = { name: m.name, kinds: [] };
    if (m.dmg) {
      let amt = m.dmg + (m.grows ? e.grow : 0) + (e.bonus || 0) + e.temper;
      if (e.dim > 0) amt *= 0.75;
      if (this.player.crack > 0) amt *= 1.5;
      info.dmg = Math.floor(amt);
      info.hits = m.hits || 1;
      info.kinds.push('attack');
    }
    if (m.ward) info.kinds.push('ward');
    if (m.temper || m.allyTemper || m.heal) info.kinds.push('buff');
    if (m.dim || m.crack || m.ivy || m.soot || m.shade || m.sootCards) info.kinds.push('debuff');
    if (m.summon) info.kinds.push('summon');
    info.move = m;
    return info;
  }

  // ---------------- damage ----------------
  damagePlayer(amt, opts) {
    const p = this.player;
    let blocked = 0;
    if (!opts.pierce) { blocked = Math.min(p.ward, amt); p.ward -= blocked; }
    const through = amt - blocked;
    p.hp -= through;
    this.stats.taken += through;
    this.fx.push({ t: 'hit', who: 'p', amount: through, blocked, kind: opts.kind, from: opts.from, hp: Math.max(0, p.hp), ward: p.ward });
    if (p.hp <= 0) { p.hp = 0; this.over = true; this.lost = true; this.fx.push({ t: 'lose' }); }
  }

  damageEnemy(e, amt, opts) {
    if (!e.alive) return 0;
    let blocked = 0;
    if (!opts.pierce) { blocked = Math.min(e.ward, amt); e.ward -= blocked; }
    const through = Math.min(e.hp, amt - blocked);
    e.hp -= amt - blocked;
    this.stats.dealt += Math.max(0, through);
    this.fx.push({ t: 'hit', who: 'e', idx: e.slot, amount: amt - blocked, blocked, kind: opts.kind, color: opts.color || null, hp: Math.max(0, e.hp), ward: e.ward });
    if (e.hp <= 0) this.killEnemy(e);
    // the Briar's thorns answer your attacks
    if (opts.kind === 'attack' && e.thorns > 0 && !this.over) this.damagePlayer(e.thorns, { kind: 'thorns' });
    return through;
  }

  killEnemy(e) {
    e.hp = 0;
    e.alive = false;
    e.ward = 0;
    this.fx.push({ t: 'die', idx: e.slot });
    if (e.def.boss) for (const o of this.enemies) if (o.alive) { o.alive = false; o.hp = 0; this.fx.push({ t: 'die', idx: o.slot }); }
    if (this.alive().length === 0) { this.over = true; this.won = true; this.fx.push({ t: 'win' }); }
    this.fixMark();
  }

  alive() { return this.enemies.filter((e) => e.alive); }

  fixMark() {
    const m = this.enemies[this.marked];
    if (m && m.alive) return;
    const a = this.enemies.find((e) => e.alive);
    this.marked = a ? a.slot : 0;
  }

  // Player attack damage with every modifier. colors: glass colors involved (for the Rose Eye's iris).
  attackValue(e, base, colors, seam) {
    let amt = base;
    if (!seam) {
      amt += this.player.temper;
      if (this.player.dim > 0) amt *= 0.75;
    }
    if (e && e.crack > 0) amt *= 1.5;
    if (e && e.iris && colors && colors.includes(e.iris)) amt *= 0.5;
    return Math.max(0, Math.floor(amt));
  }

  hitEnemy(e, base, colors, seam) {
    if (!e || !e.alive || this.over) return 0;
    return this.damageEnemy(e, this.attackValue(e, base, colors, seam), { kind: seam ? 'seam' : 'attack', color: colors ? colors[0] : null });
  }

  gainWard(n) {
    if (n <= 0) return;
    this.player.ward += n;
    this.fx.push({ t: 'ward', who: 'p', amount: n, ward: this.player.ward });
  }

  heal(n) {
    const p = this.player;
    const h = Math.min(n, p.maxHp - p.hp);
    p.hp += h;
    this.fx.push({ t: 'heal', who: 'p', amount: h, hp: p.hp });
  }

  applyIvy(e, n, raw) {
    if (!e || !e.alive) return;
    const amt = n + (raw ? 0 : this.has('seed') ? 1 : 0);
    if (amt <= 0) return;
    e.ivy += amt;
    this.fx.push({ t: 'status', who: 'e', idx: e.slot, key: 'ivy', amount: amt });
  }

  applyStatus(e, key, n) {
    if (!e || !e.alive || n <= 0) return;
    e[key] += n;
    this.fx.push({ t: 'status', who: 'e', idx: e.slot, key, amount: n });
  }

  drawCards(n) {
    if (this.noDraw) { this.pendingDraws = (this.pendingDraws || 0) + n; return; }
    for (let i = 0; i < n; i++) {
      if (this.hand.length >= 10) break;
      if (this.drawPile.length === 0) {
        if (this.discard.length === 0) break;
        this.drawPile = this.rng.shuffle(this.discard.splice(0));
        this.fx.push({ t: 'reshuffle' });
      }
      const c = this.drawPile.pop();
      this.hand.push(c);
      this.fx.push({ t: 'draw', uid: c.uid });
    }
  }

  // ---------------- playing panes ----------------
  costOf(inst) { return cardStats(inst).cost; }

  canPlay(handIdx) {
    if (this.over) return false;
    const inst = this.hand[handIdx];
    if (!inst) return false;
    return this.costOf(inst) <= this.player.light;
  }

  deepenMult() { return this.has('grozing') ? 2 : 1.5; }

  // What happens at the seam if this card is set next. Used for previews too.
  seamFor(inst) {
    const st = cardStats(inst);
    const prev = this.window[this.window.length - 1];
    const res = { kind: null, blend: null, mult: 1 };
    if (this.leaf) res.mult *= 2;
    if (!prev) {
      if (this.deepenNext && st.color !== 'S') { res.kind = 'deepen'; res.mult *= this.deepenMult(); }
      return res;
    }
    if (st.color === 'S' || prev.color === 'S') { res.kind = 'dark'; return res; }
    if (this.player.soot > 0) { res.kind = 'soot'; return res; }
    if (this.deepenNext || prev.color === 'X' || prev.color === st.color) {
      res.kind = 'deepen';
      res.mult *= this.deepenMult();
      return res;
    }
    if (st.color === 'X') { res.kind = 'clear'; return res; }
    const b = blendOf(prev.color, st.color);
    if (b) { res.kind = 'blend'; res.blend = b; }
    return res;
  }

  playCard(handIdx, targetIdx) {
    if (!this.canPlay(handIdx)) return false;
    const p = this.player;
    const inst = this.hand[handIdx];
    const st = cardStats(inst);
    if (targetIdx !== undefined && targetIdx !== null && this.enemies[targetIdx] && this.enemies[targetIdx].alive) this.marked = targetIdx;
    this.fixMark();
    const target = this.enemies[this.marked];
    p.light -= st.cost;
    this.hand.splice(handIdx, 1);
    const prev = this.window[this.window.length - 1] || null;
    const seam = this.seamFor(inst);
    const slot = this.window.length;
    this.window.push({ uid: inst.uid, id: inst.id, up: inst.up, color: st.color });
    this.panesTotal++;
    this.stats.played++;
    if (st.color === 'C') this.cobaltThisTurn++;
    this.fx.push({ t: 'pane', slot, uid: inst.uid, id: inst.id, color: st.color, target: target ? target.slot : -1 });
    // consume the flags the seam used
    if (seam.kind === 'soot') p.soot--;
    this.deepenNext = false;
    this.leaf = false;
    if (seam.kind) this.fx.push({ t: 'seam', slot, kind: seam.kind, blend: seam.blend ? seam.blend.id : null, color: seam.blend ? seam.blend.color : st.color });
    if (seam.kind === 'deepen') this.stats.deepens++;
    if (seam.kind === 'blend') {
      this.fireBlend(seam.blend, prev.color, st.color, target, slot);
      if (this.has('loupe') && this.blendsThisTurn === 0 && !this.over) this.fireBlend(seam.blend, prev.color, st.color, target, slot);
      this.blendsThisTurn++;
      this.stats.blends++;
    }
    if (st.color === 'X') this.deepenNext = true;
    // the pane's own effect
    if (!this.over) {
      const ctx = this.makeContext(st, seam.mult, prev, target);
      ctx.deep = seam.kind === 'deepen';
      st.def.play(ctx);
    }
    if (p.powers.moss && st.color === 'V') this.gainWard(p.powers.moss);
    // where the card goes
    if (st.type === 'power' || st.shatter) { this.shattered.push(inst); this.fx.push({ t: 'shatter', uid: inst.uid }); }
    else this.discard.push(inst);
    // bell clapper
    if (this.has('clapper') && this.panesTotal % 8 === 0 && !this.over) {
      this.fx.push({ t: 'clapper' });
      for (const e of this.alive()) this.hitEnemy(e, 8, null, true);
    }
    // radiance when the window fills
    if (!this.over && this.window.length >= this.slotsNeeded()) this.radiance(false);
    this.fixMark();
    return true;
  }

  fireBlend(b, c1, c2, target, slot) {
    const colors = [c1, c2];
    this.fx.push({ t: 'blend', id: b.id, slot, color: b.color, target: target ? target.slot : -1 });
    switch (b.id) {
      case 'ember': {
        const n = 3 + (this.has('emberlens') ? 3 : 0);
        for (const e of this.alive()) this.hitEnemy(e, n, colors, true);
        break;
      }
      case 'violet': this.applyStatus(target, 'crack', this.has('violet') ? 2 : 1); break;
      case 'briar': this.applyIvy(target, 2 + (this.has('briarpin') ? 2 : 0)); break;
      case 'halo': this.gainWard(4 + (this.has('gilthalo') ? 3 : 0)); break;
      case 'tide': this.heal(2 + (this.has('shell') ? 2 : 0)); break;
      case 'bloom': this.drawCards(1); break;
    }
  }

  colorsInWindow() {
    let mask = 0;
    for (const w of this.window) {
      const i = COLOR_KEYS.indexOf(w.color);
      if (i >= 0) mask |= 1 << i;
    }
    let n = 0;
    for (let i = 0; i < 4; i++) if (mask & (1 << i)) n++;
    return n;
  }

  radiance(keep) {
    const p = this.player;
    if (p.shade > 0) {
      this.fx.push({ t: 'eclipsed' });
      if (!keep) { this.window.length = 0; this.fx.push({ t: 'clearWindow', radiant: false }); }
      return;
    }
    const colors = this.colorsInWindow();
    const per = 2 + (this.has('rosemed') ? 2 : 0);
    const dmg = per * colors;
    this.stats.radiances++;
    this.fx.push({ t: 'radiance', colors, dmg });
    for (const e of this.alive()) this.hitEnemy(e, dmg, null, true);
    if (p.powers.kindle && !this.over) { p.light += 1; this.fx.push({ t: 'light', amount: 1 }); this.drawCards(p.powers.kindle); }
    if (!keep) { this.window.length = 0; this.fx.push({ t: 'clearWindow', radiant: true }); }
  }

  makeContext(st, mult, prev, target) {
    const self = this;
    const p = this.player;
    const colorsArr = [st.color];
    const c = {
      mult,
      prev: prev ? prev.color : null,
      prevInst: prev,
      deep: false,
      colors: this.colorsInWindow(),
      completes: this.window.length >= this.slotsNeeded(),
      target,
      wardNow: p.ward,
      N(i) {
        const nn = st.n[i];
        if (!nn) return 0;
        return nn[0] === 'x' ? nn[1] : Math.floor(nn[1] * mult);
      },
      count(color) { let k = 0; for (const w of self.window) if (w.color === color) k++; return k; },
      hit(n, times = 1) { for (let k = 0; k < times; k++) self.hitEnemy(target, n, colorsArr, false); },
      hitAll(n) { for (const e of self.alive()) self.hitEnemy(e, n, colorsArr, false); },
      hitRandom(n) { const a = self.alive(); if (a.length) self.hitEnemy(self.rng.pick(a), n, colorsArr, false); },
      ward(n) { self.gainWard(n); },
      crack(n) { self.applyStatus(target, 'crack', n); },
      dim(n) { self.applyStatus(target, 'dim', n); },
      dimAll(n) { for (const e of self.alive()) self.applyStatus(e, 'dim', n); },
      ivy(n, raw) { self.applyIvy(target, n, raw); },
      ivyAll(n) { for (const e of self.alive()) self.applyIvy(e, n); },
      ivyRandom(n) { const a = self.alive(); if (a.length) self.applyIvy(self.rng.pick(a), n); },
      draw(n) { self.drawCards(n); },
      light(n) { p.light += n; self.fx.push({ t: 'light', amount: n }); },
      heal(n) { self.heal(n); },
      temper(n) { p.temper += n; self.fx.push({ t: 'status', who: 'p', key: 'temper', amount: n }); },
      thorns(n) { p.thorns += n; self.fx.push({ t: 'status', who: 'p', key: 'thorns', amount: n }); },
      power(key, n) { p.powers[key] = (p.powers[key] || 0) + n; self.fx.push({ t: 'power', key, amount: n }); },
      nextDeepen() { self.deepenNext = true; },
      goldLeaf() { self.leaf = true; self.fx.push({ t: 'leaf' }); },
      radianceNow() { self.radiance(true); },
      echoPrev() {
        if (!prev || prev.id === 'a_gilt' || prev.color === 'S') return;
        const pst = cardStats({ id: prev.id, up: prev.up });
        const ctx2 = self.makeContext(pst, mult, self.window[self.window.length - 3] || null, target);
        pst.def.play(ctx2);
      },
    };
    return c;
  }

  // Numbers to print on a card right now (with Temper, Dim, Crack, and the seam it would make).
  displayNumbers(inst, withSeam) {
    const st = cardStats(inst);
    const mult = withSeam ? this.seamFor(inst).mult : (this.leaf ? 2 : 1);
    const target = this.enemies[this.marked];
    const out = [];
    for (const nn of st.n) {
      const [k, v] = nn;
      let val = k === 'x' ? v : Math.floor(v * mult);
      let base = v;
      if (k === 'd') {
        val = this.attackValue(target && target.alive ? target : null, val, [st.color], false);
        base = v;
      }
      if (k === 'v' && this.has('seed')) val += 1;
      out.push({ v: val, base, kind: k });
    }
    return out;
  }

  // ---------------- cloning for the bot ----------------
  clone() {
    const c = Object.create(Combat.prototype);
    c.run = this.run;
    c.rng = Object.assign(Object.create(Object.getPrototypeOf(this.rng)), this.rng);
    c.fx = [];
    c.noDraw = true;
    c.pendingDraws = 0;
    c.player = Object.assign({}, this.player, { powers: Object.assign({}, this.player.powers) });
    c.enemies = this.enemies.map((e) => Object.assign({}, e, { history: e.history.slice(), flags: Object.assign({}, e.flags) }));
    c.drawPile = this.drawPile.slice();
    c.hand = this.hand.slice();
    c.discard = this.discard.slice();
    c.shattered = this.shattered.slice();
    c.window = this.window.map((w) => Object.assign({}, w));
    for (const k of ['turn', 'panesTotal', 'cobaltThisTurn', 'blendsThisTurn', 'deepenNext', 'leaf', 'marked', 'over', 'won', 'lost', 'elite', 'boss']) c[k] = this[k];
    c.stats = Object.assign({}, this.stats);
    return c;
  }
}

export { COLOR_KEYS };
export function cardDef(id) { return CARDS[id]; }
