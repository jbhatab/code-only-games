// One climb through the cathedral: the deck, health, gold, relics and the branching map.

import { RNG } from '../util/rng.js';
import { CARDS, STARTER, REWARD_POOL, canUpgrade, cardStats } from '../data/cards.js';
import { RELICS, RELIC_POOL } from '../data/relics.js';
import { ENCOUNTERS } from '../data/enemies.js';
import { EVENTS } from '../data/events.js';

export const ROWS = 9; // floors before the boss
export const COLS = 5;

export class Run {
  constructor(seed) {
    this.seed = seed;
    this.rng = new RNG(seed);
    this.uid = 1;
    this.maxHp = 70;
    this.hp = 70;
    this.gold = 99;
    this.deck = STARTER.map((id) => ({ uid: this.nextUid(), id, up: false }));
    this.relics = [];
    this.pos = null;
    this.floor = 0;
    this.pendingRemove = 0;
    this.stats = { kills: 0, fights: 0, elites: 0, dealt: 0, blends: 0, radiances: 0, turns: 0, played: 0 };
    this.won = false;
    this.lost = false;
    this.seenEvents = [];
    this.map = genMap(this.rng.fork());
  }

  nextUid() { return this.uid++; }
  has(relic) { return this.relics.includes(relic); }

  heal(n) { this.hp = Math.min(this.maxHp, this.hp + n); }
  damage(n) { this.hp = Math.max(1, this.hp - n); }

  addCard(id, up = false) {
    const inst = { uid: this.nextUid(), id, up };
    this.deck.push(inst);
    return inst;
  }
  removeCard(uid) {
    const i = this.deck.findIndex((c) => c.uid === uid);
    if (i >= 0) this.deck.splice(i, 1);
  }
  upgradeCard(uid) {
    const c = this.deck.find((d) => d.uid === uid);
    if (c && canUpgrade(c)) c.up = true;
  }
  upgradeRandom(n, rng) {
    const pool = rng.shuffle(this.deck.filter(canUpgrade));
    let k = 0;
    for (const c of pool.slice(0, n)) { c.up = true; k++; }
    return k;
  }
  gainRelic(id) {
    if (!id || this.relics.includes(id)) return null;
    this.relics.push(id);
    if (id === 'heart') { this.maxHp += 12; this.hp += 12; }
    return RELICS[id].name;
  }
  relicChoices(rng, n) {
    const pool = RELIC_POOL.filter((r) => !this.relics.includes(r));
    return rng.shuffle(pool.slice()).slice(0, n);
  }
  gainRandomRelic(rng) {
    const [id] = this.relicChoices(rng, 1);
    return this.gainRelic(id);
  }
  addRandomCard(rng, rarity) {
    const pool = REWARD_POOL.filter((id) => !rarity || CARDS[id].rarity === rarity);
    const id = rng.pick(pool);
    this.addCard(id);
    return CARDS[id].name;
  }
  duplicateRandom(rng) {
    const pool = this.deck.filter((c) => CARDS[c.id].rarity !== 'S' && CARDS[c.id].type !== 'status');
    const src = pool.length ? rng.pick(pool) : rng.pick(this.deck);
    if (!src) return null;
    this.addCard(src.id, src.up);
    return cardStats(src).name;
  }

  // ----- the map -----
  node(id) { return this.map.nodes[id]; }
  available() {
    if (this.pos === null) return this.map.nodes.filter((n) => n.row === 0).map((n) => n.id);
    return this.node(this.pos).next.slice();
  }
  moveTo(id) {
    this.pos = id;
    const n = this.node(id);
    n.visited = true;
    this.floor = n.row + 1;
  }

  encounterFor(node, rng) {
    if (node.type === 'boss') return { ids: ENCOUNTERS.boss[0].slice(), boss: true };
    if (node.type === 'elite') {
      const done = this.stats.eliteIds || [];
      const pool = ENCOUNTERS.elite.filter((e) => !done.includes(e[0]));
      const pick = rng.pick(pool.length ? pool : ENCOUNTERS.elite);
      this.stats.eliteIds = done.concat([pick[0]]);
      return { ids: pick.slice(), elite: true };
    }
    const tier = node.row <= 1 ? 'easy' : node.row <= 4 ? 'mid' : 'hard';
    const last = this.lastEncounter || '';
    let pick;
    for (let i = 0; i < 8; i++) { pick = rng.pick(ENCOUNTERS[tier]); if (pick.join() !== last) break; }
    this.lastEncounter = pick.join();
    return { ids: pick.slice() };
  }

  cardRewards(rng, elite) {
    const w = elite ? { C: 40, U: 44, R: 16 } : { C: 60, U: 32, R: 8 };
    const out = [];
    let guard = 0;
    while (out.length < 3 && guard++ < 100) {
      const rar = rng.weighted(['C', 'U', 'R'], (k) => w[k]);
      const pool = REWARD_POOL.filter((id) => CARDS[id].rarity === rar && !out.includes(id));
      if (pool.length) out.push(rng.pick(pool));
    }
    return out;
  }

  price(base) { return Math.round(base * (this.has('purse') ? 0.8 : 1)); }

  shopStock(rng) {
    const cards = [];
    const rar = ['C', 'C', 'U', 'U', 'R'];
    for (const r of rar) {
      const pool = REWARD_POOL.filter((id) => CARDS[id].rarity === r && !cards.find((c) => c.id === id));
      const id = rng.pick(pool);
      const base = r === 'C' ? rng.int(44, 56) : r === 'U' ? rng.int(68, 82) : rng.int(118, 140);
      cards.push({ id, price: this.price(base), sold: false });
    }
    const relics = this.relicChoices(rng, 2).map((id) => ({ id, price: this.price(rng.int(140, 170)), sold: false }));
    return { cards, relics, removePrice: this.price(60), removed: false };
  }

  pickEvent(rng) {
    let pool = EVENTS.filter((e) => !this.seenEvents.includes(e.id));
    if (!pool.length) pool = EVENTS;
    const ev = rng.pick(pool);
    this.seenEvents.push(ev.id);
    return ev;
  }

  score() {
    const s = this.stats;
    return Math.max(0, Math.round((this.floor > 0 ? this.floor - 1 : 0) * 50 + s.kills * 10 + s.radiances * 5 + (this.won ? 1000 + this.hp * 5 : 0)));
  }
}

// Branching map: COLS lanes, ROWS rows, then the boss. Paths never cross.
export function genMap(rng) {
  const nodes = [];
  const grid = [];
  for (let r = 0; r < ROWS; r++) grid.push(new Array(COLS).fill(null));
  const edges = new Set();
  const starts = rng.shuffle([0, 1, 2, 3, 4]).slice(0, 4);
  starts.push(starts[0]);
  for (const s of starts) {
    let c = s;
    const path = [c];
    for (let r = 1; r < ROWS; r++) {
      let opts = [c - 1, c, c + 1].filter((x) => x >= 0 && x < COLS);
      // forbid crossing an existing diagonal edge
      opts = opts.filter((nc) => {
        if (nc === c) return true;
        const crossKey = `${r - 1}:${nc}>${r}:${c}`;
        return !edges.has(crossKey);
      });
      const nc = rng.pick(opts);
      edges.add(`${r - 1}:${c}>${r}:${nc}`);
      c = nc;
      path.push(c);
    }
  }
  // create nodes
  for (const e of edges) {
    const [a, b] = e.split('>');
    for (const k of [a, b]) {
      const [r, c] = k.split(':').map(Number);
      if (!grid[r][c]) {
        const n = { id: nodes.length, row: r, col: c, type: 'fight', next: [], prev: [], visited: false, jx: rng.range(-0.18, 0.18), jy: rng.range(-0.15, 0.15) };
        grid[r][c] = n;
        nodes.push(n);
      }
    }
  }
  for (const e of edges) {
    const [a, b] = e.split('>');
    const [r1, c1] = a.split(':').map(Number);
    const [r2, c2] = b.split(':').map(Number);
    const n1 = grid[r1][c1], n2 = grid[r2][c2];
    if (!n1.next.includes(n2.id)) { n1.next.push(n2.id); n2.prev.push(n1.id); }
  }
  // boss
  const boss = { id: nodes.length, row: ROWS, col: 2, type: 'boss', next: [], prev: [], visited: false, jx: 0, jy: 0 };
  nodes.push(boss);
  for (const n of nodes) if (n.row === ROWS - 1) { n.next.push(boss.id); boss.prev.push(n.id); }
  for (const n of nodes) n.next.sort((a, b) => nodes[a].col - nodes[b].col);
  // room types
  const byRow = (r) => nodes.filter((n) => n.row === r);
  for (const n of nodes) {
    if (n.type === 'boss') continue;
    if (n.row === 0) { n.type = 'fight'; continue; }
    if (n.row === 4) { n.type = 'treasure'; continue; }
    if (n.row === ROWS - 1) { n.type = 'rest'; continue; }
    const parentTypes = n.prev.map((p) => nodes[p].type);
    const w = { fight: 46, event: 24, elite: n.row >= 3 ? 14 : 0, shop: n.row >= 2 ? 10 : 0, rest: n.row >= 3 && n.row !== ROWS - 2 ? 10 : 0 };
    let t;
    for (let i = 0; i < 12; i++) {
      t = rng.weighted(Object.keys(w), (k) => w[k]);
      if ((t === 'rest' || t === 'shop' || t === 'elite') && parentTypes.includes(t)) continue;
      break;
    }
    n.type = t;
  }
  // make sure there is at least one shop and two elites somewhere
  const ensure = (type, count, rows) => {
    let have = nodes.filter((n) => n.type === type).length;
    const cands = rng.shuffle(nodes.filter((n) => n.type === 'fight' && rows.includes(n.row)));
    while (have < count && cands.length) { cands.pop().type = type; have++; }
  };
  ensure('shop', 1, [2, 3, 5, 6]);
  ensure('elite', 2, [3, 5, 6, 7]);
  ensure('event', 2, [1, 2, 3, 5, 6]);
  void byRow;
  return { nodes, rows: ROWS, cols: COLS, bossId: boss.id };
}
