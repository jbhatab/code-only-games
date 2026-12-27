// The rules of the stall. Pure state, advanced in fixed 1/60 s ticks, no drawing here.

import { REGULARS, WAVES, UPGRADES, PRICE_BASE, PRICE_TOPPING } from './data.js';
import * as L from './layout.js';
import { rng, clamp, lerp, EventRing, TAU, damp } from './util.js';
import { Noodles, STRANDS } from './noodles.js';
import { figure } from './figure.js';

export const DT = 1 / 60;
export const COOK_TIME = 5.2;
const MAX_LANTERNS = 5;

class Customer {
  constructor(def, idx) { this.def = def; this.idx = idx; this.chop = [0, 0, 0]; this.reset(); }
  reset() {
    this.present = false; this.state = 'away'; this.seat = -1; this.qi = -1;
    this.x = 8; this.z = L.STREET_Z; this.y = 0; this.face = 0; this.walk = 0; this.speed = 0;
    this.path = []; this.patience = 1; this.pmax = 1; this.order = null; this.bowl = null;
    this.timer = 0; this.talk = ''; this.talkT = 0; this.bites = 0; this.biteT = 0; this.bitePhase = 0;
    this.tea = false; this.result = 0; this.react = ''; this.reactT = 0; this.sit = 0; this.waitLine = false;
    this.served = false; this.chop[0] = 0; this.chop[1] = 0; this.chop[2] = 0; this.lean = 0; this.look = 0;
    this.shake = 0; this.cheer = 0;
  }
}

class Bowl {
  constructor(id) {
    this.id = id;
    this.cont = { type: 'bowl', x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, liquidY: -1, R: 0.2823, h: 0.2, rimR: 0.24, hot: false, stir: 0 };
    this.top = { scallion: 0, egg: 0, pork: 0, fishcake: 0, nori: 0, chili: 0 };
    this.reset();
  }
  reset() {
    this.active = false; this.where = 'none'; this.spot = -1; this.cust = null;
    this.noodles = false; this.nq = 0; this.drained = false; this.portion = -1;
    this.broth = null; this.fill = 0; this.heat = 0; this.mixed = false; this.spill = 0;
    for (const k in this.top) this.top[k] = 0;
    this.pop = 0; this.x = 0; this.y = 0; this.z = 0; this.vx = 0; this.vy = 0; this.vz = 0;
    this.tx = 0; this.ty = 0; this.tz = 0; this.slosh = 0; this.sx = 0; this.sz = 0; this.order = 0;
  }
  empty() { return !this.noodles && !this.broth && this.toppingCount() === 0; }
  toppingCount() { let n = 0; for (const k in this.top) if (this.top[k] > (k === 'chili' ? 0.3 : 0)) n++; return n; }
  has(k) { return k === 'chili' ? this.top.chili > 0.3 : this.top[k] > 0; }
}

class Basket {
  constructor(i) {
    this.i = i;
    this.cont = { type: 'basket', x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, liquidY: -1, r: L.BASKET_R, h: L.BASKET_H, hot: false, stir: 0 };
    this.reset();
  }
  reset() {
    this.state = 'empty'; this.portion = -1; this.t = 0; this.x = 0; this.y = 0; this.z = 0;
    this.vx = 0; this.vy = 0; this.vz = 0; this.vy2 = 0; this.hx = 0; this.hz = 0; this.ready = false; this.over = false; this.bob = 0;
    this.on = false;
  }
}

export class Sim {
  constructor() {
    this.events = new EventRing(512);
    this.noodles = new Noodles();
    this.rand = rng(7);
    this.customers = REGULARS.map((d, i) => new Customer(d, i));
    this.bowls = [];
    for (let i = 0; i < 13; i++) this.bowls.push(new Bowl(i));
    this.baskets = [new Basket(0), new Basket(1), new Basket(2)];
    this.pots = L.POTS.map((p, i) => ({ i, type: p.type, x: p.x, z: p.z, r: p.r, heat: 1, stirV: 0, swirl: 0, ladle: { x: p.x + 0.2, y: L.POT_LIQUID + 0.1, z: p.z - 0.05, fill: 0, tilt: 0, held: false } }));
    this.handCont = { type: 'hand', x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, liquidY: -1, hot: false, stir: 0 };
    this.hand = {
      kind: '', ref: -1, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, pvx: 0, pvy: 0, pvz: 0,
      tx: 0, ty: 0, tz: 0, tkind: '', tref: -1, tx2: 0, tz2: 0, mode: '', angle: 0, shakeSign: 0, shakeN: 0,
      chopX: 0, chopZ: 0, chopT: 0, portion: -1, content: 0, t: 0, pouring: 0, drained: false, valid: true, dwell: 0, dwellRef: -1,
    };
    this.picks = [];
    for (let i = 0; i < 40; i++) this.picks.push({ kind: '', ref: 0, x: 0, y: 0, z: 0, r: 0 });
    this.targs = [];
    for (let i = 0; i < 20; i++) this.targs.push({ kind: '', ref: 0, x: 0, y: 0, z: 0, r: 0 });
    this.nPicks = 0; this.nTargs = 0;
    this.spotBowl = [null, null, null, null];
    this.spotTimer = [0, 0, 0, 0];
    this.board = { stalk: 1, pile: 0, roll: 1, slices: 0, stalkT: 0, rollT: 0, knifeX: L.STALK.x0, knifeZ: L.STALK.z, knifeY: 0, knifeT: 0 };
    this.chiliJug = { x: L.TRAY_ITEMS.chili.x, y: L.WS, z: L.TRAY_ITEMS.chili.z, tilt: 0 };
    this.offers = [];
    this.reset(1);
    this.titleTableau();
  }

  // a few regulars already on their stools while the title is up
  titleTableau() {
    const seat = (id, s, tea) => {
      const c = this.customers.find((q) => q.def.id === id);
      c.reset(); c.present = true; c.state = 'wait'; c.seat = s; this.seats[s] = c;
      c.x = L.SEATS_X[s]; c.z = L.SEAT_Z; c.face = 0; c.sit = 1; c.pmax = 60; c.patience = 60; c.tea = !!tea;
      c.order = { cat: false, broth: c.def.broth, tops: [] };
    };
    seat('mori', 1, true); seat('lulu', 2); seat('bruno', 4, true);
  }

  reset(seed = 1) {
    this.rand.seed(seed * 9301 + 49297);
    this.seed = seed;
    this.phase = 'title'; this.sub = 'wave'; this.result = '';
    this.time = 0; this.waveTime = 0; this.wave = 0; this.subTime = 0;
    this.coins = 0; this.takings = 0; this.tips = 0; this.served = 0; this.perfect = 0; this.walkouts = 0; this.queueLeft = 0;
    this.streak = 0; this.bestStreak = 0; this.refused = 0;
    this.lanterns = MAX_LANTERNS;
    this.up = {};
    this.spawned = 0; this.nextSpawn = 0; this.waveDone = false;
    this.seats = [null, null, null, null, null, null];
    this.queue = [];
    for (const c of this.customers) c.reset();
    for (const b of this.bowls) b.reset();
    for (const b of this.baskets) b.reset();
    for (const p of this.noodles.portions) { p.active = false; p.c = null; }
    for (const p of this.pots) { p.heat = 1; p.stirV = 0; p.ladle.held = false; p.ladle.fill = 0; }
    this.spotBowl = [null, null, null, null]; this.spotTimer = [0, 0, 0, 0];
    this.board.stalk = 1; this.board.pile = 0; this.board.roll = 1; this.board.slices = 0;
    this.board.stalkT = 0; this.board.rollT = 0;
    this.releaseHand(true);
    this.layoutBaskets();
    this.layoutBowls(true);
    this.rain = WAVES[0].rain; this.rainTarget = this.rain;
    this.calm = 0; this.thunder = 0; this.closingT = 0; this.flash = 0;
    this.offers.length = 0;
    this.servedLog = [];
    this.catThisWave = false;
    this.clockH = 19; this.clockM = 0;
    this.pourSound = 0; this.boilLevel = 0;
  }

  // ---------- setup helpers ----------
  basketCount() { return this.up.basket3 ? 3 : 2; }
  bowlCount() { return this.up.bowl4 ? 4 : 3; }

  layoutBaskets() {
    const slots = L.basketSlots(this.basketCount());
    for (let i = 0; i < 3; i++) {
      const b = this.baskets[i];
      b.on = i < slots.length;
      if (!b.on) continue;
      b.hx = L.BOIL.x + slots[i][0]; b.hz = L.BOIL.z + slots[i][1];
      if (this.hand.kind !== 'basket' || this.hand.ref !== i) { b.x = b.hx; b.z = b.hz; b.y = this.basketRestY(b); }
    }
  }
  basketRestY(b) { return b.state === 'cook' ? L.BOIL.waterY - 0.25 : L.BOIL.waterY - 0.02; }

  layoutBowls(fresh) {
    const xs = L.bowlSpots(this.bowlCount());
    for (let s = 0; s < 4; s++) {
      if (s >= xs.length) continue;
      if (!this.spotBowl[s]) { if (fresh) this.newBowlAt(s, true); }
      const b = this.spotBowl[s];
      if (b && b.where === 'spot') { b.tx = xs[s]; b.tz = L.BOWL_Z; b.ty = L.WS + 0.05; if (fresh) { b.x = b.tx; b.y = b.ty; b.z = b.tz; } }
    }
  }

  newBowlAt(s, instant) {
    const b = this.bowls.find((q) => !q.active);
    if (!b) return null;
    b.reset(); b.active = true; b.where = 'spot'; b.spot = s; b.pop = instant ? 1 : 0;
    const xs = L.bowlSpots(this.bowlCount());
    b.x = b.tx = xs[s]; b.y = b.ty = L.WS + 0.05; b.z = b.tz = L.BOWL_Z;
    this.spotBowl[s] = b;
    if (!instant) this.events.push('bowlPop', b.x, b.y, b.z);
    return b;
  }

  // ---------- flow ----------
  start(seed) {
    this.reset(seed || this.seed || 1);
    this.phase = 'play';
    this.beginWave(0);
  }

  beginWave(w) {
    this.wave = w; this.sub = 'wave'; this.waveTime = 0; this.spawned = 0;
    const W = WAVES[w];
    this.nextSpawn = W.first; this.rainTarget = W.rain; this.catThisWave = false;
    this.events.push('waveStart', w);
  }

  waveExpected(w) { const W = WAVES[w]; return W.first + (W.count - 1) * W.gap + 26; }

  endWave() {
    if (this.wave >= WAVES.length - 1) { this.beginClosing('win'); return; }
    this.sub = 'break'; this.subTime = 0;
    this.rollOffers();
    this.events.push('waveEnd', this.wave);
  }

  rollOffers() {
    const pool = UPGRADES.filter((u) => (u.repeat ? this.lanterns < MAX_LANTERNS : !this.up[u.id]));
    // the lantern is offered whenever one is out
    const out = [];
    const lantern = pool.find((u) => u.id === 'lantern');
    const rest = pool.filter((u) => u.id !== 'lantern');
    for (let i = rest.length - 1; i > 0; i--) { const j = this.rand.int(i + 1); const t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
    if (lantern) out.push(lantern);
    while (out.length < 3 && rest.length) out.push(rest.shift());
    this.offers = out.map((u) => u.id);
  }

  buy(id) {
    if (this.phase !== 'play' || this.sub !== 'break') return false;
    const u = UPGRADES.find((x) => x.id === id);
    if (!u || !this.offers.includes(id) || this.coins < u.cost) return false;
    this.coins -= u.cost;
    if (id === 'lantern') { this.lanterns = Math.min(MAX_LANTERNS, this.lanterns + 1); this.events.push('relight', this.lanterns - 1); }
    else this.up[id] = true;
    this.offers = this.offers.filter((x) => x !== id);
    if (id === 'basket3') this.layoutBaskets();
    if (id === 'bowl4') { this.layoutBowls(false); if (!this.spotBowl[3]) this.newBowlAt(3, false); this.layoutBowls(false); }
    if (id === 'radio') for (const c of this.customers) { c.pmax *= 1.25; c.patience *= 1.25; }
    this.events.push('buy', 0, 0, 0, 0, 0, id);
    return true;
  }

  nextWave() {
    if (this.phase !== 'play' || this.sub !== 'break') return;
    this.beginWave(this.wave + 1);
  }

  beginClosing(result) {
    if (this.sub === 'closing') return;
    this.sub = 'closing'; this.subTime = 0; this.result = result;
    this.releaseHand(false);
    this.events.push('closing', 0, 0, 0, 0, 0, result);
  }

  // ---------- tick ----------
  tick(dt) {
    if (this.phase === 'title') { this.ambient(dt); return; }
    if (this.phase === 'over') { this.ambient(dt); this.subTime += dt; return; }
    this.time += dt;
    this.subTime += dt;
    if (this.sub === 'wave') {
      this.waveTime += dt;
      this.spawnTick();
    } else if (this.sub === 'break') {
      if (this.subTime > 40) this.nextWave();
    } else if (this.sub === 'closing') {
      this.closingT = this.subTime;
      if (this.subTime > 3.2) { this.phase = 'over'; this.subTime = 0; this.events.push('over', 0, 0, 0, 0, 0, this.result); }
    }
    this.updateClock();
    this.handTick(dt);
    this.customersTick(dt);
    this.stationTick(dt);
    this.bowlsTick(dt);
    this.noodles.tick(dt);
    this.ambient(dt);
    if (this.sub === 'wave' && this.spawned >= WAVES[this.wave].count && !this.customers.some((c) => c.present)) this.endWave();
  }

  ambient(dt) {
    this.rain = damp(this.rain, this.rainTarget, 0.5, dt);
    this.flash = Math.max(0, this.flash - dt * 3);
    if (this.phase === 'play' && this.sub === 'wave' && this.wave === 2 && this.rand() < dt * 0.04) { this.flash = 1; this.events.push('thunder'); }
    // stations idle too (pots simmer on the title screen)
    if (this.phase !== 'play') this.stationTick(dt);
  }

  updateClock() {
    const W = WAVES[this.wave];
    const next = WAVES[this.wave + 1];
    const start = W.clock[0] * 60 + W.clock[1] + (W.clock[0] < 12 ? 24 * 60 : 0);
    let end = next ? next.clock[0] * 60 + next.clock[1] + (next.clock[0] < 12 ? 24 * 60 : 0) : 25 * 60;
    let f = this.sub === 'wave' ? clamp(this.waveTime / this.waveExpected(this.wave), 0, 1) : 1;
    if (this.sub === 'closing' || this.phase === 'over') f = 1;
    const m = Math.round(lerp(start, end, f));
    this.clockH = Math.floor(m / 60) % 24; this.clockM = m % 60;
  }

  spawnTick() {
    const W = WAVES[this.wave];
    if (this.spawned >= W.count || this.waveTime < this.nextSpawn) return;
    const freeSeat = this.seats.indexOf(null) >= 0;
    if (!freeSeat && this.queue.length >= 3) { this.nextSpawn += 1; return; }
    const pool = this.customers.filter((c) => !c.present && (!c.def.cat || (this.wave > 0 && !this.catThisWave)));
    if (!pool.length) { this.nextSpawn += 1; return; }
    // regulars rotate: prefer ones seen least
    pool.sort((a, b) => (a.visits || 0) - (b.visits || 0) + (this.rand() - 0.5) * 1.5);
    const c = pool[0];
    if (c.def.cat) this.catThisWave = true;
    this.spawned++;
    const jitter = (this.rand() - 0.5) * W.gap * 0.6;
    this.nextSpawn = this.waveTime + W.gap + jitter * (this.wave >= 2 ? 1 : 0.4);
    this.spawnCustomer(c);
  }

  spawnCustomer(c) {
    c.reset(); c.present = true; c.visits = (c.visits || 0) + 1;
    const left = this.rand() < 0.5;
    c.x = left ? -8 : 8; c.z = L.STREET_Z - 0.3 - this.rand() * 0.4; c.face = left ? Math.PI / 2 : -Math.PI / 2;
    c.order = this.makeOrder(c);
    const W = WAVES[this.wave];
    c.pmax = W.patience * c.def.patience * (this.up.radio ? 1.25 : 1); c.patience = c.pmax;
    const free = [];
    for (let i = 0; i < 6; i++) if (!this.seats[i]) free.push(i);
    if (free.length) this.toSeat(c, free[this.rand.int(free.length)]);
    else {
      c.state = 'queue'; c.qi = this.queue.length; this.queue.push(c);
      const q = L.QUEUE[c.qi];
      c.path = [[q[0], q[1]]];
      c.patience = c.pmax * 1.4;
    }
    this.events.push('arrive', c.x, 0, c.z, c.idx);
  }

  toSeat(c, s) {
    this.seats[s] = c; c.seat = s; c.state = 'walk';
    const sx = L.SEATS_X[s];
    c.path = [[sx, L.STREET_Z + 0.1], [sx, L.SEAT_Z - 0.25]];
  }

  makeOrder(c) {
    const d = c.def;
    if (d.cat) return { cat: true, broth: null, tops: ['fishcake'] };
    const W = WAVES[this.wave];
    const r = this.rand();
    let n = W.toppings;
    if (this.wave === 0) n = r < 0.45 ? 0 : 1;
    else if (this.wave === 1) n = r < 0.4 ? 1 : 2;
    else if (this.wave === 2) n = r < 0.45 ? 2 : 3;
    else n = r < 0.3 ? 2 : 3;
    const tops = [];
    for (const k of d.likes) if (tops.length < n && W.pool.includes(k) && !tops.includes(k)) tops.push(k);
    let guard = 0;
    while (tops.length < n && guard++ < 20) { const k = this.rand.pick(W.pool); if (!tops.includes(k)) tops.push(k); }
    let broth = d.broth;
    if (this.wave >= 1 && this.rand() < 0.22) broth = broth === 'gold' ? 'dark' : 'gold';
    return { cat: false, broth, tops };
  }

  say(c, kind, chance = 1) {
    if (this.rand() > chance) return;
    const arr = c.def.lines[kind];
    c.talk = this.rand.pick(arr); c.talkT = 2.6;
    this.events.push('talk', c.x, 1.9, c.z, c.idx, 0, kind);
  }

  customersTick(dt) {
    for (const c of this.customers) {
      if (!c.present) continue;
      c.timer += dt;
      if (c.talkT > 0) c.talkT -= dt;
      if (c.reactT > 0) c.reactT -= dt;
      c.shake = Math.max(0, c.shake - dt * 2.5);
      c.cheer = Math.max(0, c.cheer - dt * 1.2);
      // walking along a path
      if (c.path.length) {
        const [px, pz] = c.path[0];
        const dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz);
        const sp = 1.9 * c.def.speed;
        if (d < 0.05) { c.path.shift(); }
        else {
          const st = Math.min(d, sp * dt);
          c.x += dx / d * st; c.z += dz / d * st;
          c.face = angleDamp(c.face, Math.atan2(dx, dz), 10, dt);
          c.walk += dt * sp * 4.2; c.speed = sp;
        }
      } else c.speed = damp(c.speed, 0, 10, dt);

      switch (c.state) {
        case 'queue':
          c.patience -= dt * 0.5 * this.patienceRate();
          c.face = angleDamp(c.face, 0.5, 4, dt);
          if (c.patience <= 0) this.leaveQueue(c);
          break;
        case 'walk':
          if (!c.path.length) { c.state = 'sitdown'; c.timer = 0; c.face = angleDamp(c.face, 0, 1, dt); }
          break;
        case 'sitdown':
          c.face = angleDamp(c.face, 0, 12, dt);
          c.sit = Math.min(1, c.timer / 0.5);
          c.z = lerp(L.SEAT_Z - 0.25, L.SEAT_Z, c.sit);
          if (c.timer > 0.5) { c.state = 'wait'; c.timer = 0; this.events.push('order', c.x, 2.1, c.z, c.idx); this.say(c, 'hi', 0.45); }
          break;
        case 'wait': {
          c.patience -= dt * this.patienceRate();
          const f = c.patience / c.pmax;
          if (!c.waitLine && f < 0.45) { c.waitLine = true; this.say(c, 'wait', 0.6); }
          if (c.patience <= 0) this.stormOff(c);
          break;
        }
        case 'eat':
          this.eatTick(c, dt);
          break;
        case 'leave':
          c.sit = Math.max(0, 1 - c.timer / 0.4);
          if (c.timer > 0.4 && c.seat >= 0) {
            const s = c.seat;
            if (c.bowl) { this.freeBowl(c.bowl); c.bowl = null; }
            this.seats[s] = null; c.seat = -1;
            const away = c.x < 0 ? -8.5 : 8.5;
            c.path = [[c.x, L.STREET_Z - 0.2], [away, L.STREET_Z - 0.5 - this.rand() * 0.4]];
            this.pullQueue();
          }
          if (c.seat < 0 && !c.path.length) { c.present = false; c.state = 'away'; }
          break;
      }
    }
  }

  patienceRate() {
    // the rush makes people a little more anxious; tea and radio are handled in pmax
    return 1;
  }

  leaveQueue(c) {
    const i = this.queue.indexOf(c);
    if (i >= 0) this.queue.splice(i, 1);
    c.state = 'leave'; c.timer = 1; c.seat = -1;
    c.path = [[-8.5, L.STREET_Z - 0.6]];
    this.queueLeft++;
    this.events.push('queueLeave', c.x, 1.6, c.z, c.idx);
    this.relayoutQueue();
  }

  relayoutQueue() {
    this.queue.forEach((q, i) => { q.qi = i; const p = L.QUEUE[i]; q.path = [[p[0], p[1]]]; });
  }

  pullQueue() {
    while (this.queue.length) {
      const free = this.seats.indexOf(null);
      if (free < 0) return;
      const c = this.queue.shift();
      c.qi = -1;
      c.patience = Math.max(c.patience, c.pmax * 0.75);
      this.toSeat(c, free);
      c.path.unshift([c.x + 0.3, L.STREET_Z + 0.1]);
      this.relayoutQueue();
    }
  }

  stormOff(c) {
    c.state = 'leave'; c.timer = 0; c.react = 'angry'; c.reactT = 3;
    this.say(c, 'angry');
    this.walkouts++; this.streak = 0;
    this.lanterns = Math.max(0, this.lanterns - 1);
    this.events.push('storm', c.x, 1.7, c.z, c.idx);
    this.events.push('lanternOut', this.lanterns);
    if (this.lanterns <= 0) this.beginClosing('lose');
  }

  eatTick(c, dt) {
    const b = c.bowl;
    c.biteT += dt;
    const biteLen = 1.5;
    const ph = c.biteT / biteLen;
    // chopstick tip path: down into the bowl, up toward the mouth
    const bx = b ? b.x : c.x, bz = b ? b.z : L.LEDGE_Z, by = b ? b.y : L.LEDGE_Y;
    const F = c.fig || (c.fig = figure(c.def));
    const mouthY = F.hipSeat + F.headY + F.mouthDY, mouthZ = c.z + F.mouthDZ;
    let tx, ty, tz;
    if (ph < 0.3) { const k = ph / 0.3; tx = bx; ty = by + lerp(0.3, 0.06, k); tz = bz; }
    else if (ph < 0.75) { const k = (ph - 0.3) / 0.45; const e = k * k * (3 - 2 * k); tx = lerp(bx, c.x, e * 0.8); ty = lerp(by + 0.06, mouthY - 0.05, e); tz = lerp(bz, mouthZ, e); }
    else { tx = c.x; ty = mouthY - 0.05; tz = mouthZ; }
    c.chop[0] = tx; c.chop[1] = ty; c.chop[2] = tz;
    c.bitePhase = ph;
    if (b && b.portion >= 0) {
      const N = this.noodles;
      if (ph >= 0.3 && !c._pinned && !c._slurped) { if (N.pinSome(b.portion, 4) > 0) { c._pinned = true; this.events.push('lift', tx, ty, tz, c.idx); } }
      if (c._pinned) N.setPin(b.portion, tx, ty, tz);
      if (c._pinned && ph >= 0.78 && !c._slurped) { N.slurpPinned(b.portion); c._slurped = true; this.events.push('slurp', c.x, mouthY, c.z, c.idx); }
    }
    if (ph >= 1) {
      c.biteT = 0; c._pinned = false; c._slurped = false; c.bites++;
      if (b && b.portion >= 0) {
        if (this.noodles.remaining(b.portion) <= 0) c.bites = 99;
      } else if (c.bites >= 3) c.bites = 99;
      if (b) { b.fill = Math.max(0.1, b.fill - 0.14); for (const k of ['egg', 'pork', 'fishcake', 'nori']) if (b.top[k] > 0 && c.bites > 2 && this.rand() < 0.5) b.top[k]--; if (c.bites > 2) b.top.scallion = 0; }
      if (c.bites >= 99 || c.bites >= 6) { c.state = 'leave'; c.timer = 0; c.react = 'full'; c.reactT = 2; this.events.push('done', c.x, 1.7, c.z, c.idx); }
    }
  }

  // ---------- serving ----------
  serve(b, c) {
    const o = c.order;
    if (o.cat) { this.refuse(c, b); return false; }
    if (!b.noodles || !b.broth || b.fill < 0.3) { this.refuse(c, b); return false; }
    if (b.mixed || b.broth !== o.broth) { this.refuse(c, b); return false; }
    const need = o.tops;
    let got = 0;
    for (const k of need) if (b.has(k)) got++;
    let extra = 0;
    for (const k in b.top) if (b.has(k) && !need.includes(k)) extra++;
    const tq = need.length ? got / need.length - 0.15 * extra : 1 - 0.15 * extra;
    const fq = b.fill < 0.7 ? clamp((b.fill - 0.3) / 0.4, 0, 1) * 0.8 : b.fill <= 1.03 ? 1 : 0.55;
    const q = clamp(0.28 * b.nq + 0.14 * fq + 0.13 * b.heat + 0.4 * clamp(tq, 0, 1) + 0.05 * (b.drained ? 1 : 0), 0, 1);
    const p = clamp(c.patience / c.pmax, 0, 1);
    const price = PRICE_BASE + PRICE_TOPPING * need.length;
    let tip = Math.round((1.6 + 1.3 * need.length) * c.def.tip * (0.25 + 0.75 * q) * (0.55 + 0.75 * p));
    const perfect = q > 0.86 && got === need.length;
    if (perfect) tip += 2;
    this.takings += price; this.tips += tip; this.coins += tip; this.served++;
    if (perfect) { this.perfect++; this.streak++; this.bestStreak = Math.max(this.bestStreak, this.streak); }
    else this.streak = 0;
    c.result = q; c.state = 'eat'; c.timer = 0; c.bites = 0; c.biteT = 0; c._pinned = false; c._slurped = false; c.bowl = b; c.served = true;
    c.react = perfect ? 'love' : q > 0.62 ? 'happy' : 'meh'; c.reactT = 2.4; c.cheer = 1;
    this.say(c, 'happy', perfect ? 0.8 : 0.35);
    // bowl slides onto the ledge
    this.detachBowlFromSpot(b);
    b.where = 'served'; b.cust = c;
    b.tx = L.SEATS_X[c.seat]; b.ty = L.LEDGE_Y + 0.05; b.tz = L.LEDGE_Z;
    this.events.push('serve', c.x, 1.7, c.z, q, tip, perfect ? 'perfect' : q > 0.62 ? 'good' : 'okay', c);
    this.events.push('coins', c.x, 1.9, c.z, tip + price, tip);
    this.servedLog.push(Math.round(q * 100));
    if (perfect && this.streak > 0 && this.streak % 4 === 0 && this.lanterns < MAX_LANTERNS) {
      this.lanterns++; this.events.push('relight', this.lanterns - 1);
    }
    return true;
  }

  feedCat(c) {
    if (!c.order || !c.order.cat || c.state !== 'wait') return false;
    const p = clamp(c.patience / c.pmax, 0, 1);
    const tip = 2 + Math.round(2 * p);
    this.tips += tip; this.coins += tip; this.takings += 2; this.served++;
    c.result = 1; c.state = 'eat'; c.timer = 0; c.bites = 0; c.biteT = 0; c.bowl = null; c.served = true;
    c.react = 'love'; c.reactT = 2.4; c.cheer = 1;
    this.say(c, 'happy');
    this.events.push('serve', c.x, 1.4, c.z, 1, tip, 'perfect', c);
    this.events.push('coins', c.x, 1.5, c.z, tip + 2, tip);
    return true;
  }

  refuse(c, b) {
    this.refused++;
    c.shake = 1; c.patience = Math.max(0.5, c.patience - 3);
    this.events.push('refuse', c.x, 1.8, c.z, c.idx);
  }

  detachBowlFromSpot(b) {
    if (b.spot >= 0 && this.spotBowl[b.spot] === b) {
      this.spotBowl[b.spot] = null; this.spotTimer[b.spot] = 0.55;
    }
    b.spot = -1;
  }

  freeBowl(b) {
    if (b.portion >= 0) this.noodles.free(b.portion);
    b.reset();
  }

  dumpBowl(b) {
    if (b.portion >= 0) { this.noodles.free(b.portion); b.portion = -1; }
    const keep = b.spot;
    const x = b.x, z = b.z;
    b.noodles = false; b.nq = 0; b.drained = false; b.broth = null; b.fill = 0; b.heat = 0; b.mixed = false; b.spill = 0;
    for (const k in b.top) b.top[k] = 0;
    this.events.push('dump', L.BUCKET.x, L.WS + 0.2, L.BUCKET.z);
    void keep; void x; void z;
  }

  // ---------- stations ----------
  stationTick(dt) {
    // broth pots cool slowly and want stirring
    const decay = (this.up.lid ? 0.5 : 1) / 34;
    for (const p of this.pots) {
      if (this.phase === 'play' && this.sub === 'wave') p.heat = Math.max(0.12, p.heat - decay * dt);
      p.swirl += p.stirV * dt;
      p.stirV = damp(p.stirV, 0, 2.2, dt);
      const l = p.ladle;
      if (!l.held) {
        l.x = damp(l.x, p.x + 0.22, 12, dt); l.z = damp(l.z, p.z - 0.04, 12, dt); l.y = damp(l.y, L.POT_LIQUID + 0.08, 12, dt);
        l.tilt = damp(l.tilt, 0, 10, dt);
      }
    }
    // baskets cook
    let boiling = 0;
    for (const b of this.baskets) {
      if (!b.on) continue;
      const held = this.hand.kind === 'basket' && this.hand.ref === b.i;
      if (b.state === 'cook' && b.portion >= 0) {
        b.t += dt; boiling++;
        const d = b.t / COOK_TIME;
        const q = this.noodles.portions[b.portion];
        q.cook = d; q.stiff = clamp(1 - d * 1.15, 0.03, 1);
        if (!b.ready && d >= 0.92) { b.ready = true; this.events.push('ready', b.x, b.y + 0.4, b.z, b.i); }
        if (!b.over && d >= 1.6) { b.over = true; this.events.push('overcook', b.x, b.y + 0.4, b.z, b.i); }
        if (this.up.bell && d >= 1.02) { b.state = 'rest'; this.events.push('bell', b.x, b.y + 0.4, b.z, b.i); }
      }
      if (!held) {
        const ty = this.basketRestY(b);
        const ny = damp(b.y, ty, 9, dt);
        b.vy = (ny - b.y) / dt; b.y = ny;
        b.x = damp(b.x, b.hx, 10, dt); b.z = damp(b.z, b.hz, 10, dt);
      }
      const c = b.cont;
      const nx = b.x, ny = b.y, nz = b.z;
      const vx = (nx - c.x) / dt, vy = (ny - c.y) / dt, vz = (nz - c.z) / dt;
      c.ax = clamp((vx - b.vx) / dt, -200, 200) * 0.6; c.ay = clamp((vy - b.vy2) / dt, -200, 200) * 0.3; c.az = clamp((vz - b.vz) / dt, -200, 200) * 0.6;
      b.vx = vx; b.vz = vz; b.vy2 = vy;
      c.x = nx; c.y = ny; c.z = nz;
      c.liquidY = L.BOIL.waterY - ny;
      c.hot = c.liquidY > 0.05;
    }
    this.boilLevel = boiling;
    // board regrows
    const B = this.board;
    if (B.stalk <= 0.05) { B.stalkT += dt; if (B.stalkT > 0.45) { B.stalk = 1; B.stalkT = 0; this.events.push('newStalk', L.STALK.x0, L.WS, L.STALK.z); } }
    if (B.roll <= 0.05) { B.rollT += dt; if (B.rollT > 0.45) { B.roll = 1; B.rollT = 0; this.events.push('newRoll', L.ROLL.x0, L.WS, L.ROLL.z); } }
    B.knifeT = Math.max(0, B.knifeT - dt * 5);
    // fresh bowls pop onto empty spots
    const n = this.bowlCount();
    for (let s = 0; s < n; s++) {
      if (!this.spotBowl[s]) { this.spotTimer[s] -= dt; if (this.spotTimer[s] <= 0) this.newBowlAt(s, false); }
    }
    const jug = this.chiliJug;
    if (!(this.hand.kind === 'chili')) { jug.x = damp(jug.x, L.TRAY_ITEMS.chili.x, 12, dt); jug.z = damp(jug.z, L.TRAY_ITEMS.chili.z, 12, dt); jug.y = damp(jug.y, L.WS, 12, dt); jug.tilt = damp(jug.tilt, 0, 10, dt); }
  }

  bowlsTick(dt) {
    for (const b of this.bowls) {
      if (!b.active) continue;
      const held = this.hand.kind === 'bowl' && this.hand.ref === b.id;
      if (!held) {
        b.x = damp(b.x, b.tx, 14, dt); b.y = damp(b.y, b.ty, 14, dt); b.z = damp(b.z, b.tz, 14, dt);
      }
      b.pop = Math.min(1, b.pop + dt * 3.5);
      const c = b.cont;
      const vx = (b.x - c.x) / dt, vy = (b.y - c.y) / dt, vz = (b.z - c.z) / dt;
      c.ax = clamp((vx - b.vx) / dt, -150, 150) * 0.5; c.ay = clamp((vy - b.vy) / dt, -150, 150) * 0.3; c.az = clamp((vz - b.vz) / dt, -150, 150) * 0.5;
      // liquid sloshes against acceleration
      b.sx = damp(b.sx, -c.ax * 0.004, 6, dt); b.sz = damp(b.sz, -c.az * 0.004, 6, dt);
      b.vx = vx; b.vy = vy; b.vz = vz;
      c.x = b.x; c.y = b.y; c.z = b.z;
      c.liquidY = b.fill > 0 ? 0.02 + b.fill * 0.15 : -1;
      if (b.heat > 0 && b.where !== 'served') b.heat = Math.max(0, b.heat - dt * 0.004);
    }
  }

  // ---------- the hand: what the player is holding ----------
  pickables() {
    let n = 0;
    const P = this.picks;
    const add = (kind, ref, x, y, z, r) => { const p = P[n++]; p.kind = kind; p.ref = ref; p.x = x; p.y = y; p.z = z; p.r = r; };
    if (this.phase !== 'play' || this.sub === 'closing') { this.nPicks = 0; return 0; }
    add('nest', 0, L.NOODLE_BOX.x, L.WS + 0.12, L.NOODLE_BOX.z, 0.3);
    for (const b of this.baskets) if (b.on && b.portion >= 0) add('basket', b.i, b.x, b.y + 0.3, b.z, 0.2);
    for (const p of this.pots) add('ladle', p.i, p.x, L.POT_LIQUID, p.z, 0.36);
    const B = this.board;
    if (B.stalk > 0.05) add('knife', 0, lerp(L.STALK.x1, L.STALK.x0, B.stalk * 0.5), L.WS + 0.05, L.STALK.z, 0.2);
    if (B.roll > 0.05) add('knife', 1, lerp(L.ROLL.x0, L.ROLL.x1, 1 - B.roll * 0.5), L.WS + 0.07, L.ROLL.z, 0.16);
    if (B.pile > 0) add('pile', 0, L.PILE.x, L.WS + 0.04, L.PILE.z, 0.15);
    if (B.slices > 0) add('slice', 0, L.SLICES.x, L.WS + 0.04, L.SLICES.z, 0.14);
    for (const k of ['egg', 'fishcake', 'nori']) add(k, 0, L.TRAY_ITEMS[k].x, L.WS + 0.06, L.TRAY_ITEMS[k].z, 0.15);
    if (this.chiliOn()) add('chili', 0, this.chiliJug.x, L.WS + 0.1, this.chiliJug.z, 0.14);
    if (this.up.kettle) add('tea', 0, L.KETTLE.x, L.WS + 0.1, L.KETTLE.z, 0.18);
    for (const b of this.spotBowl) if (b && b.where === 'spot' && b.pop > 0.5) add('bowl', b.id, b.x, b.y + 0.08, b.z, 0.25);
    this.nPicks = n;
    return n;
  }

  chiliOn() { return this.wave >= 2 || this.up.chili; }

  targets(kind) {
    let n = 0;
    const T = this.targs;
    const add = (k, ref, x, y, z, r) => { const t = T[n++]; t.kind = k; t.ref = ref; t.x = x; t.y = y; t.z = z; t.r = r; };
    const spotBowls = (filter) => { for (const b of this.spotBowl) if (b && b.where === 'spot' && (!filter || filter(b))) add('bowl', b.id, b.x, b.y + 0.1, b.z, 0.27); };
    switch (kind) {
      case 'nest': for (const b of this.baskets) if (b.on && b.portion < 0 && b.state === 'empty') add('basket', b.i, b.hx, L.BOIL.waterY, b.hz, 0.2); break;
      case 'basket': spotBowls((b) => !b.noodles); add('bucket', 0, L.BUCKET.x, L.WS + 0.15, L.BUCKET.z, 0.22); break;
      case 'ladle': case 'chili': spotBowls(); break;
      case 'pile': case 'slice': case 'egg': case 'nori': spotBowls(); break;
      case 'fishcake': spotBowls(); for (const c of this.customers) if (c.present && c.state === 'wait' && c.order.cat) add('cust', c.idx, c.x, 1.45, c.z, 0.45); break;
      case 'bowl': for (const c of this.customers) if (c.present && c.state === 'wait') add('cust', c.idx, c.x, 1.62, c.z, 0.5); add('bucket', 0, L.BUCKET.x, L.WS + 0.15, L.BUCKET.z, 0.22); break;
      case 'tea': for (const c of this.customers) if (c.present && c.state === 'wait' && !c.tea) add('cust', c.idx, c.x, 1.62, c.z, 0.5); break;
    }
    this.nTargs = n;
    return n;
  }

  // Pointer pressed on a pickable.
  grab(kind, ref, wx, wy, wz) {
    if (this.phase !== 'play' || this.sub === 'closing') return false;
    if (this.hand.kind) this.releaseHand(false);
    const h = this.hand;
    h.kind = kind; h.ref = ref; h.t = 0; h.tkind = ''; h.tref = -1; h.shakeN = 0; h.shakeSign = 0; h.drained = false; h.pouring = 0; h.valid = true;
    h.tx = wx; h.ty = wy; h.tz = wz;
    h.x = wx; h.y = wy; h.z = wz; h.px = wx; h.py = wy; h.pz = wz; h.vx = h.vy = h.vz = 0; h.pvx = h.pvy = h.pvz = 0;
    switch (kind) {
      case 'nest': {
        const id = this.noodles.alloc();
        if (id < 0) { h.kind = ''; return false; }
        this.noodles.makeNest(id, (this.time * 1000) | 0);
        this.noodles.portions[id].c = this.handCont;
        h.portion = id;
        this.handCont.x = wx; this.handCont.y = wy; this.handCont.z = wz;
        break;
      }
      case 'basket': {
        const b = this.baskets[ref];
        b.state = 'held';
        this.events.push('liftBasket', b.x, b.y, b.z, b.i);
        h.y = b.y;
        break;
      }
      case 'ladle': {
        const p = this.pots[ref];
        p.ladle.held = true; p.ladle.fill = 0;
        h.mode = 'stir';
        h.angle = Math.atan2(wz - p.z, wx - p.x);
        break;
      }
      case 'knife': {
        this.chop(ref, wx, wz);
        h.chopX = wx; h.chopZ = wz;
        break;
      }
      case 'pile':
        if (this.board.pile < 3) { h.valid = false; this.events.push('invalid', L.PILE.x, L.WS, L.PILE.z, 0, 0, 'pile'); }
        break;
      case 'bowl': {
        const b = this.bowls[ref];
        b.where = 'hand';
        if (b.portion >= 0) this.noodles.wake(b.portion);
        break;
      }
    }
    this.events.push('grab', wx, wy, wz, 0, 0, kind);
    return true;
  }

  // Pointer moved while holding: world point on the hold plane and the hovered target (or '').
  handTo(wx, wy, wz, tkind, tref) {
    const h = this.hand;
    if (!h.kind) return;
    h.tx = wx; h.ty = wy; h.tz = wz; h.tkind = tkind || ''; h.tref = tref == null ? -1 : tref;
  }

  handTick(dt) {
    const h = this.hand;
    if (!h.kind) return;
    h.t += dt;
    // aim point: pointer, pulled toward the hovered target
    let ax = h.tx, az = h.tz, ay = L.HOLD_Y;
    let tgt = null;
    if (h.tkind) { tgt = this.targetPos(h.tkind, h.tref); if (tgt) { ax = lerp(ax, tgt[0], 0.55); az = lerp(az, tgt[2], 0.55); } }
    if (h.kind === 'bowl') ay = L.WS + 0.2;
    if (h.kind === 'basket') ay = L.HOLD_Y + 0.12;
    if (h.kind === 'knife') ay = L.WS + 0.1;
    const nx = ax, nz = az;
    let ny = damp(h.y, ay, 18, dt);
    // ladle: stir inside its pot, carry outside
    if (h.kind === 'ladle') {
      const p = this.pots[h.ref];
      const d = Math.hypot(nx - p.x, nz - p.z);
      if (h.mode === 'stir' && d > p.r * 1.15) { h.mode = 'carry'; h.content = 1.3; p.ladle.fill = 1; this.events.push('scoop', p.x, L.POT_LIQUID, p.z, p.i); }
      else if (h.mode === 'carry' && d < p.r * 0.85) { h.mode = 'stir'; h.angle = Math.atan2(nz - p.z, nx - p.x); }
      if (h.mode === 'stir') {
        ny = L.POT_LIQUID - 0.02;
        const a = Math.atan2(nz - p.z, nx - p.x);
        let da = a - h.angle; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
        h.angle = a;
        if (d > 0.06 && Math.abs(da) < 1.2) {
          p.heat = Math.min(1, p.heat + Math.abs(da) / TAU * 0.3);
          p.stirV = damp(p.stirV, da / dt, 6, dt);
          if (Math.abs(da) > 0.02) this.stirring = 0.2;
        }
        p.ladle.x = nx; p.ladle.z = nz; p.ladle.y = ny; p.ladle.fill = 0; p.ladle.tilt = 0;
      } else {
        p.ladle.x = nx; p.ladle.z = nz; p.ladle.y = ny;
        p.ladle.fill = clamp(h.content / 1.3, 0, 1);
      }
    }
    h.px = h.x; h.py = h.y; h.pz = h.z;
    h.x = nx; h.y = ny; h.z = nz;
    const vx = (h.x - h.px) / dt, vy = (h.y - h.py) / dt, vz = (h.z - h.pz) / dt;
    const ax2 = (vx - h.pvx) / dt, ay2 = (vy - h.pvy) / dt, az2 = (vz - h.pvz) / dt;
    h.pvx = vx; h.pvy = vy; h.pvz = vz;
    h.vx = vx; h.vy = vy; h.vz = vz;
    this.stirring = Math.max(0, (this.stirring || 0) - dt);

    // shaking the basket drains it: count sharp reversals of motion
    if (h.kind === 'basket') {
      const b = this.baskets[h.ref];
      b.x = h.x; b.y = h.y; b.z = h.z;
      const sp = Math.hypot(vx, vz);
      if (sp > 2.2) {
        const main = Math.abs(vx) > Math.abs(vz) ? Math.sign(vx) * 1 : Math.sign(vz) * 2;
        if (h.shakeSign && main === -h.shakeSign) {
          h.shakeN++;
          this.events.push('shake', h.x, h.y, h.z, h.shakeN);
          if (h.shakeN >= 2 && !h.drained) { h.drained = true; this.events.push('drain', h.x, h.y, h.z); }
        }
        h.shakeSign = main;
      }
    }
    if (h.kind === 'nest') { this.handCont.x = h.x; this.handCont.y = h.y; this.handCont.z = h.z; }
    if (h.kind === 'bowl') { const b = this.bowls[h.ref]; b.x = h.x; b.y = h.y; b.z = h.z; }
    if (h.kind === 'chili') { const j = this.chiliJug; j.x = h.x; j.y = h.y; j.z = h.z; }
    void ax2; void ay2; void az2;

    // pouring into the hovered bowl, once the pour has settled over it (passing over a bowl spills nothing)
    h.pouring = 0;
    const tid = h.tkind === 'bowl' ? h.tref : -1;
    if (tid !== h.dwellRef) { h.dwellRef = tid; h.dwell = 0; } else h.dwell += dt;
    if ((h.kind === 'ladle' && h.mode === 'carry' && h.content > 0) || h.kind === 'chili') {
      const b = h.tkind === 'bowl' && h.dwell > 0.14 ? this.bowls[h.tref] : null;
      const tiltT = b ? 1 : 0;
      if (h.kind === 'ladle') this.pots[h.ref].ladle.tilt = damp(this.pots[h.ref].ladle.tilt, tiltT, 14, dt);
      else this.chiliJug.tilt = damp(this.chiliJug.tilt, tiltT, 14, dt);
      if (b && b.where === 'spot') {
        if (h.kind === 'ladle') {
          const p = this.pots[h.ref];
          if (p.ladle.tilt > 0.5) {
            let amt = Math.min(1.45 * dt, h.content);
            if (this.up.ladle) amt = Math.min(amt, Math.max(0, 0.9 - b.fill));
            if (amt > 0) {
              if (b.broth && b.broth !== p.type) b.mixed = true;
              b.heat = b.fill + amt > 0 ? (b.heat * b.fill + p.heat * amt) / (b.fill + amt) : p.heat;
              b.broth = b.broth || p.type;
              b.fill += amt; h.content -= amt;
              if (b.fill > 1.04) { b.spill += amt; b.fill = Math.min(b.fill, 1.12); }
              h.pouring = 1;
              if (b.portion >= 0) this.noodles.wake(b.portion);
            }
            p.ladle.fill = clamp(h.content / 1.3, 0, 1);
          }
        } else if (this.chiliJug.tilt > 0.5) {
          b.top.chili = Math.min(1.4, b.top.chili + dt * 1.1);
          h.pouring = 2;
        }
      }
    }
    this.pourSound = h.pouring;

    // the knife keeps chopping as the pointer scrubs across the board
    if (h.kind === 'knife') {
      const B = this.board;
      B.knifeX = h.tx; B.knifeZ = h.tz;
      const moved = Math.hypot(h.tx - h.chopX, h.tz - h.chopZ);
      if (moved > 0.09 && h.t - h.chopT > 0.08) {
        h.chopX = h.tx; h.chopZ = h.tz;
        const onStalk = h.ref === 0 ? Math.abs(h.tz - L.STALK.z) < 0.3 && h.tx > L.STALK.x0 - 0.15 && h.tx < L.STALK.x1 + 0.12
          : Math.abs(h.tz - L.ROLL.z) < 0.3 && h.tx > L.ROLL.x0 - 0.12 && h.tx < L.ROLL.x1 + 0.15;
        if (onStalk) { this.chop(h.ref, h.tx, h.tz); h.chopT = h.t; }
      }
    }
  }

  targetPos(kind, ref) {
    const o = this._tp || (this._tp = [0, 0, 0]);
    if (kind === 'bowl') { const b = this.bowls[ref]; o[0] = b.x; o[1] = b.y; o[2] = b.z; return o; }
    if (kind === 'basket') { const b = this.baskets[ref]; o[0] = b.hx; o[1] = L.BOIL.waterY; o[2] = b.hz; return o; }
    if (kind === 'bucket') { o[0] = L.BUCKET.x; o[1] = L.WS; o[2] = L.BUCKET.z; return o; }
    if (kind === 'cust') { const c = this.customers[ref]; o[0] = c.x; o[1] = L.LEDGE_Y; o[2] = L.LEDGE_Z; return o; }
    return null;
  }

  chop(which, x, z) {
    const B = this.board;
    const mult = this.up.knife ? 2 : 1;
    if (which === 0) {
      if (B.stalk <= 0.05) return;
      B.stalk = Math.max(0, B.stalk - 0.13);
      B.pile = Math.min(9, B.pile + mult);
      B.knifeX = lerp(L.STALK.x1, L.STALK.x0, B.stalk); B.knifeZ = L.STALK.z;
    } else {
      if (B.roll <= 0.05) return;
      B.roll = Math.max(0, B.roll - 0.2);
      B.slices = Math.min(4, B.slices + mult);
      B.knifeX = lerp(L.ROLL.x0, L.ROLL.x1, 1 - B.roll); B.knifeZ = L.ROLL.z;
    }
    B.knifeT = 1;
    this.events.push('chop', B.knifeX, L.WS + 0.05, B.knifeZ, which);
    void x; void z;
  }

  // Pointer released: act on the hovered target.
  release() {
    const h = this.hand;
    if (!h.kind) return;
    const k = h.kind, t = h.tkind, r = h.tref;
    let ok = false;
    if (h.valid) {
      if (k === 'nest' && t === 'basket') {
        const b = this.baskets[r];
        if (b.portion < 0 && b.state === 'empty') {
          b.portion = h.portion; b.state = 'cook'; b.t = 0; b.ready = false; b.over = false;
          b.y = L.BOIL.waterY + 0.25; // drops in from above
          const q = this.noodles.portions[h.portion];
          this.noodles.transfer(h.portion, this.handCont, b.cont, 0, -1.5, 0);
          q.rigid = false;
          h.portion = -1;
          this.events.push('plop', b.hx, L.BOIL.waterY, b.hz, b.i);
          ok = true;
        }
      } else if (k === 'basket') {
        const bk = this.baskets[r === -1 ? h.ref : h.ref];
        if (t === 'bowl') {
          const b = this.bowls[r];
          if (!b.noodles && b.where === 'spot') {
            const d = bk.t / COOK_TIME;
            let nq = d < 0.6 ? 0.25 : d < 0.9 ? lerp(0.5, 1, (d - 0.6) / 0.3) : d <= 1.38 ? 1 : d < 2.3 ? lerp(1, 0.3, (d - 1.38) / 0.92) : 0.22;
            if (!h.drained) nq *= 0.85;
            b.noodles = true; b.nq = nq; b.drained = h.drained; b.portion = bk.portion;
            const q = this.noodles.portions[bk.portion];
            q.cook = d; q.stiff = clamp(1 - d * 1.15, 0.03, 1);
            this.noodles.transfer(bk.portion, bk.cont, b.cont, h.vx * 0.3, -0.5, h.vz * 0.3);
            bk.portion = -1; bk.state = 'empty'; bk.t = 0; bk.ready = false; bk.over = false;
            this.events.push('noodlesIn', b.x, b.y + 0.1, b.z, nq, h.drained ? 1 : 0);
            ok = true;
          }
        } else if (t === 'bucket') {
          this.noodles.free(bk.portion); bk.portion = -1; bk.state = 'empty'; bk.t = 0; bk.ready = false; bk.over = false;
          this.events.push('dump', L.BUCKET.x, L.WS + 0.2, L.BUCKET.z);
          ok = true;
        }
        if (!ok) { bk.state = bk.portion >= 0 ? 'cook' : 'empty'; }
        ok = true; // the basket always goes back to its hook
      } else if ((k === 'pile' || k === 'slice' || k === 'egg' || k === 'fishcake' || k === 'nori') && t === 'bowl') {
        const b = this.bowls[r];
        const key = k === 'pile' ? 'scallion' : k === 'slice' ? 'pork' : k;
        if (b.top[key] < 2) {
          b.top[key]++;
          if (k === 'pile') this.board.pile -= 3;
          if (k === 'slice') this.board.slices--;
          this.events.push('topping', b.x, b.y + 0.12, b.z, b.id, 0, key);
          if (b.portion >= 0) this.noodles.wake(b.portion);
          ok = true;
        }
      } else if (k === 'fishcake' && t === 'cust') {
        ok = this.feedCat(this.customers[r]);
      } else if (k === 'bowl') {
        const b = this.bowls[h.ref];
        if (t === 'cust') ok = this.serve(b, this.customers[r]);
        else if (t === 'bucket') { this.dumpBowl(b); ok = true; }
        if (b.where === 'hand') b.where = 'spot';
      } else if (k === 'tea' && t === 'cust') {
        const c = this.customers[r];
        if (!c.tea && c.state === 'wait') { c.tea = true; c.patience = Math.min(c.pmax, c.patience + c.pmax * 0.45); c.react = 'tea'; c.reactT = 1.6; this.events.push('tea', c.x, 1.6, c.z, c.idx); ok = true; }
      } else if (k === 'ladle' || k === 'chili' || k === 'knife') ok = true;
    }
    if (!ok && k !== 'ladle' && k !== 'knife') this.events.push('cancel', h.x, h.y, h.z, 0, 0, k);
    this.events.push('drop', h.x, h.y, h.z, ok ? 1 : 0, 0, k);
    this.releaseHand(false);
  }

  releaseHand(silent) {
    const h = this.hand;
    if (h.kind === 'nest' && h.portion >= 0) { this.noodles.free(h.portion); }
    if (h.kind === 'ladle') { const p = this.pots[h.ref]; p.ladle.held = false; p.ladle.fill = 0; }
    if (h.kind === 'basket') { const b = this.baskets[h.ref]; if (b.state === 'held') b.state = b.portion >= 0 ? 'cook' : 'empty'; }
    if (h.kind === 'bowl') { const b = this.bowls[h.ref]; if (b.where === 'hand') b.where = 'spot'; }
    h.kind = ''; h.ref = -1; h.portion = -1; h.tkind = ''; h.tref = -1; h.pouring = 0; h.mode = '';
    void silent;
  }

  // ---------- reporting ----------
  score() { return this.takings + this.tips; }
  stars() {
    const s = this.score();
    return this.result === 'lose' ? 0 : s >= 450 ? 3 : s >= 320 ? 2 : 1;
  }
  seatedCount() { return this.seats.filter(Boolean).length; }
}

function angleDamp(a, b, lambda, dt) {
  let d = b - a;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return a + d * (1 - Math.exp(-lambda * dt));
}
