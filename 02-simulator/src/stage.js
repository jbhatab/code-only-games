// Staged moments for the test rig: real, playable states set up directly.

import * as L from './layout.js';
import { COOK_TIME } from './sim.js';

function seatNow(sim, c, s, patienceFrac = 0.8) {
  c.reset(); c.present = true; c.visits = 1;
  c.order = sim.makeOrder(c);
  c.pmax = 52 * c.def.patience; c.patience = c.pmax * patienceFrac;
  sim.seats[s] = c; c.seat = s; c.x = L.SEATS_X[s]; c.z = L.SEAT_Z; c.face = 0; c.sit = 1;
  c.state = 'wait';
  return c;
}

function fillBowl(sim, b, o, opts = {}) {
  if (opts.noodles !== false) {
    const id = sim.noodles.alloc();
    sim.noodles.makeNest(id, 77 + b.id * 13);
    const q = sim.noodles.portions[id];
    q.rigid = false; q.cook = 1; q.stiff = 0.04;
    q.c = b.cont; b.cont.x = b.x; b.cont.y = b.y; b.cont.z = b.z;
    // start them above the bowl so they fall in and fold
    const P = sim.noodles.p;
    for (let i = id * 18 * 12 * 3; i < (id + 1) * 18 * 12 * 3; i += 3) { P[i + 1] += 0.18; sim.noodles.o[i + 1] = P[i + 1]; }
    b.noodles = true; b.nq = 1; b.drained = true; b.portion = id;
  }
  if (opts.broth !== false) { b.broth = o.broth; b.fill = opts.fill || 0.88; b.heat = 0.95; }
  if (opts.tops !== false) for (const k of o.tops) { if (k === 'chili') b.top.chili = 0.8; else b.top[k] = 1; }
}

function serveNow(sim, c) {
  const b = sim.bowls.find((q) => !q.active);
  b.reset(); b.active = true; b.where = 'served'; b.cust = c;
  b.x = b.tx = L.SEATS_X[c.seat]; b.y = b.ty = L.LEDGE_Y + 0.05; b.z = b.tz = L.LEDGE_Z;
  fillBowl(sim, b, c.order);
  c.state = 'eat'; c.bowl = b; c.timer = 0; c.bites = 0; c.biteT = Math.random(); c.result = 0.95; c.served = true;
}

export function stage(game, name) {
  const sim = game.sim;
  game.bot.setOn(false);
  sim.start(17);
  const cs = sim.customers;
  const pick = (id) => cs.find((c) => c.def.id === id);
  if (name === 'hero') {
    sim.beginWave(1); sim.spawned = 4;
    seatNow(sim, pick('mori'), 1, 0.9); seatNow(sim, pick('lulu'), 2, 0.7); seatNow(sim, pick('bruno'), 3, 0.85); seatNow(sim, pick('ume'), 4, 0.6);
    serveNow(sim, pick('mori')); serveNow(sim, pick('bruno'));
    const b0 = sim.spotBowl[0], b1 = sim.spotBowl[1];
    fillBowl(sim, b1, pick('lulu').order, { tops: false });
    fillBowl(sim, b0, pick('ume').order, { noodles: false, tops: false, fill: 0.5 });
    startBasket(sim, 0, 0.7);
    game.step(2.2);
  } else if (name === 'action' || name === 'peak') {
    const w = name === 'action' ? 2 : 3;
    sim.beginWave(w); sim.spawned = 5;
    const ids = ['pip', 'dash', 'sora', 'kiko', 'vale', 'ume'];
    ids.forEach((id, i) => seatNow(sim, pick(id), i, 0.35 + 0.1 * i));
    serveNow(sim, pick('sora'));
    for (const id of ['bruno', 'lulu', 'mori']) { const c = pick(id); c.reset(); c.present = true; c.order = sim.makeOrder(c); c.pmax = 50; c.patience = 40; c.state = 'queue'; c.qi = sim.queue.length; sim.queue.push(c); const q = L.QUEUE[c.qi]; c.x = q[0]; c.z = q[1]; }
    startBasket(sim, 0, 0.8); startBasket(sim, 1, 0.3);
    fillBowl(sim, sim.spotBowl[0], pick('pip').order, { tops: false });
    if (name === 'peak') { sim.lanterns = 2; sim.rain = 1; sim.rainTarget = 1; sim.flash = 0.8; sim.waveTime = 70; }
    else { sim.rain = 1; sim.rainTarget = 1; sim.waveTime = 30; }
    game.bot.setOn(true);
    game.step(name === 'peak' ? 1.6 : 2.4);
  } else if (name === 'shop') {
    sim.beginWave(1);
    sim.coins = 26; sim.served = 5; sim.lanterns = 4;
    sim.endWave();
    game.step(0.6);
  } else if (name === 'lose') {
    sim.beginWave(2);
    sim.served = 12; sim.perfect = 5; sim.takings = 96; sim.tips = 41; sim.walkouts = 5; sim.lanterns = 0;
    sim.beginClosing('lose');
    game.step(3.6);
  } else if (name === 'end') {
    sim.beginWave(3);
    sim.served = 31; sim.perfect = 18; sim.takings = 312; sim.tips = 148; sim.walkouts = 1; sim.lanterns = 4;
    sim.beginClosing('win');
    game.step(3.6);
  }
  game.hud.bannerT = 0;
  game.hud.coinsShown = sim.coins; game.hud.coinsEl.textContent = sim.coins;
}

function startBasket(sim, i, done) {
  const b = sim.baskets[i];
  const id = sim.noodles.alloc();
  sim.noodles.makeNest(id, 300 + i);
  const q = sim.noodles.portions[id];
  q.rigid = false; q.c = b.cont;
  b.portion = id; b.state = 'cook'; b.t = done * COOK_TIME;
}
