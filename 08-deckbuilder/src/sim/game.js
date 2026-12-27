// The game: screens, the timeline of steps, input gestures, and the glue between the run and combat.
// Runs in fixed ticks; drawing reads from it and never changes it.

import { RNG } from '../util/rng.js';
import { Run } from './run.js';
import { Combat } from './combat.js';
import { computeLayout, handSlots, handIndexAt, enemyRects, inRect } from './layout.js';
import { CARDS, cardStats, canUpgrade } from '../data/cards.js';
import { RELICS } from '../data/relics.js';
import { Bot } from './bot.js';

export const TICK = 1 / 60;
const FLIGHT = 0.2;

function store(key, val) {
  try {
    if (val === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, val);
  } catch (e) { return null; }
  return null;
}

export class Game {
  constructor() {
    this.time = 0;
    this.screen = 'title';
    this.layout = computeLayout(390, 780);
    this.inputQ = [];
    this.seq = [];
    this.fxq = [];
    this.fxSerial = 0;
    this.run = null;
    this.combat = null;
    this.overlay = null;
    this.g = { mode: null, id: -1, x: 0, y: 0, sx: 0, sy: 0, uid: -1, hover: -1, enemy: -1, widget: null, t0: 0, type: 'mouse' };
    this.pointer = { x: -1, y: -1, type: 'mouse', down: false };
    this.selected = -1; // uid of a tap-selected hand card
    this.flying = []; // panes in flight: {uid, id, up, color, x, y, rot, slot, t0}
    this.best = parseInt(store('glasswright.best') || '0', 10) || 0;
    this.runs = 0;
    this.wins = 0;
    this.losses = 0;
    this.seedBase = 1234;
    this.bot = new Bot(this);
    this.botOn = false;
    this.message = null;
    this.hint = { dragShown: false, t: 0 };
    this.lastRunTime = 0;
    this.runStart = 0;
    this.muted = store('glasswright.muted') === '1';
    this.endInfo = null;
    this.tutorial = store('glasswright.tut') !== 'done';
  }

  resize(W, H, safe) { this.layout = computeLayout(W, H, safe); }

  // ---------------- fx queue (presentation events with a time stamp) ----------------
  emit(ev, at) {
    ev.at = at === undefined ? this.time : at;
    ev.n = ++this.fxSerial;
    this.fxq.push(ev);
    if (this.fxq.length > 400) this.fxq.splice(0, this.fxq.length - 400);
  }

  drainCombatFx(mode) {
    const c = this.combat;
    if (!c) return this.time;
    let cur = this.time;
    if (mode === 'play') cur += FLIGHT;
    for (const ev of c.fx) {
      if (ev.t === 'pane') { this.emit(ev, this.time); continue; }
      if (ev.t === 'enemyAct') { this.emit(ev, cur); cur += ev.attack ? 0.3 : 0.22; continue; }
      if (ev.t === 'radiance') { cur += 0.14; this.emit(ev, cur); cur += 0.32; continue; }
      if (ev.t === 'clearWindow') { cur += ev.radiant ? 0.3 : 0.05; this.emit(ev, cur); continue; }
      if (ev.t === 'blend') { this.emit(ev, cur); cur += 0.12; continue; }
      if (ev.t === 'hit') { this.emit(ev, cur); cur += ev.who === 'p' ? 0.16 : 0.07; continue; }
      if (ev.t === 'die') { this.emit(ev, cur); cur += 0.05; continue; }
      if (ev.t === 'draw') { this.emit(ev, cur); cur += 0.06; continue; }
      this.emit(ev, cur);
    }
    c.fx.length = 0;
    this.fxBusyUntil = Math.max(this.fxBusyUntil || 0, cur);
    return cur;
  }

  // ---------------- timeline ----------------
  after(delay, fn) { this.seq.push({ d: delay, fn }); }
  busy() { return this.seq.length > 0; }

  // ---------------- top level flow ----------------
  newRun(seed) {
    this.runs++;
    this.run = new Run(seed !== undefined ? seed : (this.seedBase + this.runs * 7919) >>> 0);
    this.rng = new RNG(this.run.seed ^ 0x9e3779b9);
    this.combat = null;
    this.overlay = null;
    this.seq.length = 0;
    this.selected = -1;
    this.flying.length = 0;
    this.endInfo = null;
    this.runStart = this.time;
    this.finishing = false;
    this.enemyPhase = false;
    this.toMap();
    this.emit({ t: 'screen', screen: 'map' });
  }

  start() {
    this.newRun();
  }

  toMap() {
    this.screen = 'map';
    this.combat = null;
    this.mapReveal = this.time;
  }

  chooseNode(id) {
    const r = this.run;
    if (!r.available().includes(id) || this.busy()) return;
    r.moveTo(id);
    const node = r.node(id);
    this.emit({ t: 'nodeChosen', id });
    this.after(0.35, () => this.enterNode(node));
  }

  enterNode(node) {
    const r = this.run;
    this.emit({ t: 'screen', screen: node.type });
    if (node.type === 'fight' || node.type === 'elite' || node.type === 'boss') {
      const enc = r.encounterFor(node, this.rng);
      this.startCombat(enc);
    } else if (node.type === 'shop') {
      this.screen = 'shop';
      this.shop = r.shopStock(this.rng);
      this.shopSel = -1;
    } else if (node.type === 'event') {
      this.screen = 'event';
      this.event = { def: r.pickEvent(this.rng), result: null };
    } else if (node.type === 'rest') {
      this.screen = 'rest';
      this.restDone = false;
    } else if (node.type === 'treasure') {
      this.screen = 'treasure';
      this.treasure = { relic: r.relicChoices(this.rng, 1)[0], opened: false, gold: this.rng.int(20, 35) };
    }
  }

  startCombat(enc) {
    const r = this.run;
    this.combat = new Combat(r, enc.ids, this.rng.fork(), { elite: enc.elite, boss: enc.boss });
    this.combatInfo = enc;
    this.tutorialFight = this.tutorial;
    this.finishing = false;
    this.enemyPhase = false;
    this.screen = 'combat';
    this.selected = -1;
    this.flying.length = 0;
    this.g.mode = null;
    this.combatStart = this.time;
    this.emit({ t: 'combatStart', boss: !!enc.boss, elite: !!enc.elite });
    this.combat.start();
    this.drainCombatFx('start');
    this.playerTurnAt = this.time + 0.6;
  }

  // ---------------- combat actions ----------------
  canAct() {
    const c = this.combat;
    return this.screen === 'combat' && c && !c.over && !this.enemyPhase && this.time >= (this.playerTurnAt || 0) && !this.overlay;
  }

  visibleHand() {
    const c = this.combat;
    if (!c) return [];
    return c.hand;
  }

  tryPlay(uid, targetIdx, fromX, fromY, fromRot) {
    const c = this.combat;
    if (!this.canAct()) return false;
    const idx = c.hand.findIndex((h) => h.uid === uid);
    if (idx < 0) return false;
    const inst = c.hand[idx];
    if (!c.canPlay(idx)) {
      this.emit({ t: 'cantAfford', uid });
      return false;
    }
    const st = cardStats(inst);
    let tgt = targetIdx;
    if (!st.target) tgt = null;
    const slot = c.window.length;
    const ok = c.playCard(idx, tgt);
    if (!ok) return false;
    this.flying.push({ uid, id: inst.id, up: inst.up, color: st.color, x: fromX, y: fromY, rot: fromRot || 0, slot, t0: this.time });
    if (this.selected === uid) this.selected = -1;
    this.hint.dragShown = true;
    if (this.tutorial) { this.tutorial = false; store('glasswright.tut', 'done'); }
    const end = this.drainCombatFx('play');
    if (c.over) this.finishCombat(end);
    return true;
  }

  endTurn() {
    const c = this.combat;
    if (!this.canAct()) return;
    this.selected = -1;
    this.g.mode = null;
    const wait = Math.max(0, (this.fxBusyUntil || 0) - this.time);
    this.enemyPhase = true;
    c.endPlayerTurn();
    this.drainCombatFx('end');
    this.run.stats.turns++;
    let delay = wait + 0.45;
    const order = c.enemies.filter((e) => e.alive).map((e) => e.slot);
    for (const i of order) {
      this.after(delay, () => {
        if (c.over) return;
        c.enemyTurn(i);
        const end = this.drainCombatFx('enemy');
        if (c.over) this.finishCombat(end);
      });
      delay = 0.62;
    }
    this.after(0.5, () => {
      if (c.over) return;
      c.endEnemyPhase();
      this.drainCombatFx('turn');
      this.enemyPhase = false;
      this.playerTurnAt = this.time + 0.3;
      if (c.over) this.finishCombat(this.time + 0.5);
    });
  }

  finishCombat(at) {
    const c = this.combat;
    const r = this.run;
    if (this.finishing) return;
    this.finishing = true;
    const delay = Math.max(0.2, at - this.time) + (c.won ? 0.9 : 1.4);
    // fold combat results into the run
    r.hp = Math.max(0, c.player.hp);
    r.stats.dealt += c.stats.dealt;
    r.stats.blends += c.stats.blends;
    r.stats.radiances += c.stats.radiances;
    r.stats.played += c.stats.played;
    r.stats.kills += c.enemies.filter((e) => !e.alive).length;
    this.seq.length = 0;
    this.after(delay, () => {
      this.finishing = false;
      this.enemyPhase = false;
      if (c.lost) { this.gameOver(false); return; }
      r.stats.fights++;
      if (c.elite) r.stats.elites++;
      if (this.combatInfo.boss) { this.gameOver(true); return; }
      if (r.has('coal')) r.heal(5);
      const gold = this.rng.int(10, 18) + (c.elite ? this.rng.int(16, 24) : 0);
      r.gold += gold;
      this.reward = {
        gold,
        cards: r.cardRewards(this.rng, c.elite),
        relic: c.elite ? r.relicChoices(this.rng, 1)[0] : null,
        relicTaken: false,
        picked: false,
      };
      if (this.reward.relic) { r.gainRelic(this.reward.relic); this.reward.relicTaken = true; }
      this.screen = 'reward';
      this.combat = null;
      this.emit({ t: 'screen', screen: 'reward' });
    });
  }

  gameOver(won) {
    const r = this.run;
    r.won = won;
    r.lost = !won;
    if (won) this.wins++; else this.losses++;
    const score = r.score();
    const isBest = score > this.best;
    if (isBest) { this.best = score; store('glasswright.best', String(score)); }
    this.endInfo = { won, score, best: this.best, isBest, floor: r.floor, kills: r.stats.kills, radiances: r.stats.radiances, blends: r.stats.blends, time: this.time - this.runStart, deck: r.deck.length };
    this.lastRunTime = this.time - this.runStart;
    this.screen = 'over';
    this.combat = null;
    this.emit({ t: 'screen', screen: 'over', won });
  }

  pickReward(i) {
    const rw = this.reward;
    if (!rw || rw.picked) return;
    if (i >= 0) this.run.addCard(rw.cards[i]);
    rw.picked = true;
    rw.pickedIdx = i;
    this.emit({ t: 'rewardPick', i });
    this.after(i >= 0 ? 0.45 : 0.1, () => { this.reward = null; this.toMap(); this.emit({ t: 'screen', screen: 'map' }); });
  }

  buyCard(i) {
    const s = this.shop, r = this.run;
    const it = s.cards[i];
    if (!it || it.sold || r.gold < it.price) { this.emit({ t: 'cantAfford' }); return; }
    r.gold -= it.price;
    it.sold = true;
    r.addCard(it.id);
    this.shopSel = -1;
    this.emit({ t: 'buy', what: 'card', i });
  }
  buyRelic(i) {
    const s = this.shop, r = this.run;
    const it = s.relics[i];
    if (!it || it.sold || r.gold < it.price) { this.emit({ t: 'cantAfford' }); return; }
    r.gold -= it.price;
    it.sold = true;
    r.gainRelic(it.id);
    this.emit({ t: 'buy', what: 'relic', i });
  }
  buyRemove() {
    const s = this.shop, r = this.run;
    if (s.removed || r.gold < s.removePrice) { this.emit({ t: 'cantAfford' }); return; }
    this.openDeck('remove', (uid) => {
      r.gold -= s.removePrice;
      s.removed = true;
      r.removeCard(uid);
      this.emit({ t: 'buy', what: 'remove' });
    });
  }
  leave() {
    if (this.busy()) return;
    this.overlay = null;
    this.toMap();
    this.emit({ t: 'screen', screen: 'map' });
  }

  chooseEvent(i) {
    const ev = this.event;
    if (!ev || ev.result) return;
    const opt = ev.def.options[i];
    if (opt.needGold && this.run.gold < opt.needGold) { this.emit({ t: 'cantAfford' }); return; }
    ev.result = opt.apply(this.run, this.rng);
    ev.chosen = i;
    this.emit({ t: 'eventChoice', i });
    if (this.run.pendingRemove > 0) {
      this.run.pendingRemove = 0;
      this.openDeck('remove', (uid) => { this.run.removeCard(uid); this.emit({ t: 'buy', what: 'remove' }); });
    }
  }

  restHeal() {
    if (this.restDone) return;
    this.restDone = true;
    const amt = Math.round(this.run.maxHp * 0.3);
    this.run.heal(amt);
    this.emit({ t: 'restHeal', amount: amt });
    this.after(0.9, () => this.leave());
  }
  restAnneal() {
    if (this.restDone) return;
    this.openDeck('upgrade', (uid) => {
      this.restDone = true;
      this.run.upgradeCard(uid);
      this.emit({ t: 'anneal', uid });
      this.after(0.9, () => this.leave());
    });
  }

  openTreasure() {
    const t = this.treasure;
    if (!t || t.opened) return;
    t.opened = true;
    if (t.relic) this.run.gainRelic(t.relic);
    this.run.gold += t.gold;
    this.emit({ t: 'treasureOpen' });
  }

  openDeck(purpose, onPick, pile) {
    this.overlay = { kind: 'deck', purpose, onPick, scroll: 0, pile: pile || null, t0: this.time, sel: -1 };
    this.g.mode = null;
  }

  deckList() {
    const o = this.overlay;
    if (!o) return [];
    if (o.pile && this.combat) {
      const c = this.combat;
      const src = o.pile === 'draw' ? c.drawPile.slice().sort((a, b) => a.id.localeCompare(b.id)) : o.pile === 'discard' ? c.discard : c.shattered;
      return src;
    }
    let list = this.run ? this.run.deck : [];
    if (o.purpose === 'upgrade') list = list.filter(canUpgrade);
    if (o.purpose === 'remove') list = list.filter((c) => true);
    return list;
  }

  // ---------------- widgets: every tappable thing outside the hand ----------------
  widgets() {
    const L = this.layout, u = L.u;
    const out = [];
    const W = L.W, H = L.H, S = L.safe;
    const btn = (id, x, y, w, h, label, action, extra) => out.push(Object.assign({ id, x, y, w, h, label, action, enabled: true }, extra || {}));
    if (this.overlay && this.overlay.kind === 'deck') {
      const g = deckGrid(L, this.deckList().length, this.overlay.scroll);
      const list = this.deckList();
      for (let i = 0; i < g.cells.length; i++) {
        const c = g.cells[i];
        if (c.y + c.h < g.top || c.y > g.bottom) continue;
        btn('deckcard' + i, c.x, c.y, c.w, c.h, '', () => this.deckTap(i, list[i]), { kind: 'card', uid: list[i].uid, card: list[i] });
      }
      const closeLabel = this.overlay.purpose === 'view' ? 'Close' : 'Cancel';
      btn('close', W / 2 - 70 * u, H - S.b - 62 * u, 140 * u, 50 * u, closeLabel, () => { this.overlay = null; this.emit({ t: 'click' }); }, { style: 'main' });
      if (this.overlay.sel >= 0 && this.overlay.purpose !== 'view') {
        const label = this.overlay.purpose === 'upgrade' ? 'Anneal' : 'Remove';
        out[out.length - 1].x = W / 2 - 150 * u;
        btn('confirm', W / 2 + 10 * u, H - S.b - 62 * u, 140 * u, 50 * u, label, () => {
          const card = list[this.overlay.sel];
          const fn = this.overlay.onPick;
          this.overlay = null;
          if (card && fn) fn(card.uid);
        }, { style: 'gold' });
      }
      return out;
    }
    const topH = L.top.h;
    const tb = L.top;
    if (this.screen !== 'title' && this.screen !== 'over' && this.run) {
      btn('deck', tb.x + tb.w - 52, tb.y + 3, 46, 44, '', () => { this.openDeck('view'); this.emit({ t: 'click' }); }, { icon: 'deck', style: 'icon' });
      btn('mute', tb.x + tb.w - 102, tb.y + 3, 46, 44, '', () => { this.muted = !this.muted; store('glasswright.muted', this.muted ? '1' : '0'); this.emit({ t: 'mute' }); }, { icon: this.muted ? 'mute' : 'sound', style: 'icon' });
    }
    if (this.screen === 'title') {
      btn('begin', W / 2 - 110 * u, H * this.startAt() - 30 * u, 220 * u, 60 * u, 'Begin', () => this.start(), { style: 'gold' });
    } else if (this.screen === 'combat') {
      const c = this.combat;
      const can = this.canAct();
      btn('end', L.endTurn.x, L.endTurn.y, L.endTurn.w, L.endTurn.h, this.enemyPhase ? 'Enemy turn' : 'End Turn', () => this.endTurn(), { enabled: can, style: 'end' });
      btn('drawpile', L.drawPile.x, L.drawPile.y, L.drawPile.w, L.drawPile.h, '', () => this.openDeck('view', null, 'draw'), { style: 'pile', pile: 'draw' });
      btn('discardpile', L.discardPile.x, L.discardPile.y, L.discardPile.w, L.discardPile.h, '', () => this.openDeck('view', null, 'discard'), { style: 'pile', pile: 'discard' });
      void c;
    } else if (this.screen === 'map') {
      const nodes = mapNodePositions(L, this.run);
      const avail = this.run.available();
      for (const n of nodes) {
        if (!avail.includes(n.id)) continue;
        const r = n.r + 6;
        btn('node' + n.id, n.x - r, n.y - r, r * 2, r * 2, '', () => this.chooseNode(n.id), { kind: 'node', node: n.id });
      }
    } else if (this.screen === 'reward' && this.reward) {
      const rl = rewardLayout(L);
      this.reward.cards.forEach((id, i) => {
        const c = rl.cards[i];
        btn('reward' + i, c.x, c.y, c.w, c.h, '', () => this.pickReward(i), { kind: 'card', card: { id, up: false, uid: -100 - i }, enabled: !this.reward.picked });
      });
      btn('skip', rl.skip.x, rl.skip.y, rl.skip.w, rl.skip.h, 'Skip', () => this.pickReward(-1), { enabled: !this.reward.picked });
    } else if (this.screen === 'shop' && this.shop) {
      const sl = shopLayout(L);
      this.shop.cards.forEach((it, i) => {
        const c = sl.cards[i];
        btn('shopcard' + i, c.x, c.y, c.w, c.h, '', () => { if (this.shopSel === i) this.buyCard(i); else { this.shopSel = i; this.emit({ t: 'click' }); } }, { kind: 'card', card: { id: it.id, up: false, uid: -200 - i }, enabled: !it.sold, price: it.price, sold: it.sold });
      });
      this.shop.relics.forEach((it, i) => {
        const c = sl.relics[i];
        btn('shoprelic' + i, c.x, c.y, c.w, c.h, '', () => this.buyRelic(i), { kind: 'relic', relic: it.id, enabled: !it.sold, price: it.price, sold: it.sold });
      });
      btn('remove', sl.remove.x, sl.remove.y, sl.remove.w, sl.remove.h, this.shop.removed ? 'Sold out' : 'Remove a pane', () => this.buyRemove(), { enabled: !this.shop.removed, price: this.shop.removePrice, style: 'service' });
      btn('leave', sl.leave.x, sl.leave.y, sl.leave.w, sl.leave.h, 'Leave', () => this.leave(), { style: 'main' });
      if (this.shopSel >= 0 && !this.shop.cards[this.shopSel].sold) {
        const c = sl.cards[this.shopSel];
        const it = this.shop.cards[this.shopSel];
        btn('buy', c.x + c.w / 2 - 50 * u, c.y + c.h + 6 * u, 100 * u, 44, 'Buy ' + it.price, () => this.buyCard(this.shopSel), { style: 'gold', enabled: this.run.gold >= it.price });
      }
    } else if (this.screen === 'event' && this.event) {
      const el = eventLayout(L, this.event.def.options.length);
      if (!this.event.result) {
        this.event.def.options.forEach((o, i) => {
          const b = el.options[i];
          btn('opt' + i, b.x, b.y, b.w, b.h, o.label, () => this.chooseEvent(i), { detail: o.detail, style: 'option', enabled: !o.needGold || this.run.gold >= o.needGold });
        });
      } else {
        const b = el.options[0];
        btn('continue', b.x, b.y, b.w, b.h, 'Continue', () => this.leave(), { style: 'main' });
      }
    } else if (this.screen === 'rest') {
      const rl = restLayout(L);
      btn('rest', rl.a.x, rl.a.y, rl.a.w, rl.a.h, 'Rest', () => this.restHeal(), { detail: 'Heal ' + Math.round(this.run.maxHp * 0.3), style: 'option', icon: 'flame', enabled: !this.restDone });
      btn('anneal', rl.b.x, rl.b.y, rl.b.w, rl.b.h, 'Anneal', () => this.restAnneal(), { detail: 'Upgrade a pane', style: 'option', icon: 'anvil', enabled: !this.restDone });
    } else if (this.screen === 'treasure' && this.treasure) {
      const tl = restLayout(L);
      if (!this.treasure.opened) btn('open', W / 2 - 100 * u, tl.a.y, 200 * u, 56 * u, 'Open', () => this.openTreasure(), { style: 'gold' });
      else btn('continue', W / 2 - 100 * u, tl.a.y, 200 * u, 56 * u, 'Continue', () => this.leave(), { style: 'main' });
    } else if (this.screen === 'over') {
      btn('again', W / 2 - 110 * u, H * 0.8 - 30 * u, 220 * u, 60 * u, 'Begin again', () => this.start(), { style: 'gold' });
    }
    void topH;
    return out;
  }

  startAt() { return this.layout.mode === 'wide' ? 0.8 : 0.76; }

  deckTap(i, card) {
    const o = this.overlay;
    if (!o) return;
    if (o.purpose === 'view') { o.sel = o.sel === i ? -1 : i; this.emit({ t: 'click' }); return; }
    if (o.sel === i) {
      const fn = o.onPick;
      this.overlay = null;
      if (fn) fn(card.uid);
      return;
    }
    o.sel = i;
    this.emit({ t: 'click' });
  }

  // ---------------- input ----------------
  pushInput(ev) { this.inputQ.push(ev); }

  handleInput(ev) {
    const L = this.layout;
    this.pointer.x = ev.x; this.pointer.y = ev.y; this.pointer.type = ev.ptype || 'mouse';
    if (ev.type === 'key') { this.handleKey(ev.key); return; }
    if (ev.type === 'wheel') {
      if (this.overlay) this.overlay.scroll = Math.max(0, this.overlay.scroll + ev.dy);
      return;
    }
    const g = this.g;
    if (ev.type === 'down') {
      if (g.mode && g.id !== ev.id) return; // ignore second fingers
      this.pointer.down = true;
      g.id = ev.id; g.x = g.sx = ev.x; g.y = g.sy = ev.y; g.t0 = this.time; g.type = ev.ptype || 'mouse';
      g.mode = null; g.widget = null; g.moved = 0;
      this.emit({ t: 'pointerDown', x: ev.x, y: ev.y });
      // overlay scroll
      if (this.overlay) {
        const w = this.widgetAt(ev.x, ev.y);
        g.mode = 'overlay'; g.widget = w; g.scroll0 = this.overlay.scroll;
        return;
      }
      if (this.screen === 'combat' && this.combat && !this.combat.over) {
        const hand = this.visibleHand();
        const hi = handIndexAt(L, hand.length, ev.x, ev.y, false);
        if (hi >= 0 && this.canAct()) {
          g.mode = 'hand'; g.uid = hand[hi].uid;
          this.emit({ t: 'pickCard', uid: g.uid });
          return;
        }
        const w = this.widgetAt(ev.x, ev.y);
        if (w) { g.mode = 'button'; g.widget = w; return; }
        const ei = this.enemyAt(ev.x, ev.y);
        if (ei >= 0) { g.mode = 'enemy'; g.enemy = ei; return; }
        g.mode = 'empty';
        return;
      }
      const w = this.widgetAt(ev.x, ev.y);
      if (w) { g.mode = 'button'; g.widget = w; this.emit({ t: 'press', id: w.id }); return; }
      if (this.screen === 'title') { g.mode = 'title'; return; }
      g.mode = 'empty';
      return;
    }
    if (ev.type === 'move') {
      if (!this.pointer.down || g.id !== ev.id) {
        // hover (mouse only)
        if (this.screen === 'combat' && this.combat && (ev.ptype || 'mouse') === 'mouse') {
          const hand = this.visibleHand();
          const hi = handIndexAt(L, hand.length, ev.x, ev.y, false);
          g.hover = hi >= 0 ? hand[hi].uid : -1;
        }
        return;
      }
      const dx = ev.x - g.x, dy = ev.y - g.y;
      g.moved += Math.abs(dx) + Math.abs(dy);
      g.x = ev.x; g.y = ev.y;
      if (g.mode === 'overlay') {
        this.overlay.scroll = Math.max(0, g.scroll0 - (ev.y - g.sy));
        return;
      }
      if (g.mode === 'hand') {
        const hand = this.visibleHand();
        if (g.sy - ev.y > 26 * L.u || ev.y < L.playLine) {
          g.mode = 'drag';
          this.selected = -1;
          this.emit({ t: 'dragStart', uid: g.uid });
        } else {
          const hi = handIndexAt(L, hand.length, ev.x, ev.y, true);
          if (hi >= 0 && hand[hi].uid !== g.uid) { g.uid = hand[hi].uid; this.emit({ t: 'scrub', uid: g.uid }); }
        }
      } else if (g.mode === 'drag') {
        if (ev.y >= L.playLine + 20 * L.u) {
          // dragging back down into the hand keeps holding the card
        }
        g.enemy = this.enemyAt(ev.x, ev.y);
      }
      return;
    }
    if (ev.type === 'up' || ev.type === 'cancel') {
      if (g.id !== ev.id && g.mode) return;
      this.pointer.down = false;
      const mode = g.mode;
      g.mode = null;
      if (ev.type === 'cancel') return;
      if (mode === 'overlay') {
        if (g.moved < 12 && g.widget && inRect(g.widget, ev.x, ev.y) && g.widget.enabled) g.widget.action();
        else if (g.moved < 12 && !g.widget) { /* tap outside: nothing */ }
        return;
      }
      if (mode === 'button') {
        const w = this.widgetAt(ev.x, ev.y);
        if (w && w.id === g.widget.id && w.enabled) w.action();
        return;
      }
      if (mode === 'title') { if (ev.y > L.H * 0.45) this.start(); return; }
      if (this.screen !== 'combat' || !this.combat) return;
      if (mode === 'drag') {
        if (ev.y < L.playLine) {
          const ei = this.enemyAt(ev.x, ev.y);
          const pos = this.dragCardPos();
          this.tryPlay(g.uid, ei >= 0 ? ei : this.combat.marked, pos.x, pos.y, 0);
        } else {
          this.emit({ t: 'dragCancel', uid: g.uid });
        }
        return;
      }
      if (mode === 'hand') {
        // a tap: select, or play if it was already selected
        if (this.selected === g.uid) {
          const pos = this.selectedPos();
          this.tryPlay(g.uid, this.combat.marked, pos.x, pos.y, 0);
        } else {
          this.selected = g.uid;
          this.emit({ t: 'select', uid: g.uid });
        }
        return;
      }
      if (mode === 'enemy') {
        const ei = this.enemyAt(ev.x, ev.y);
        if (ei >= 0) {
          if (this.selected >= 0) {
            const pos = this.selectedPos();
            this.tryPlay(this.selected, ei, pos.x, pos.y, 0);
          } else {
            this.combat.marked = ei;
            this.emit({ t: 'mark', idx: ei });
          }
        }
        return;
      }
      if (mode === 'empty') {
        if (this.selected >= 0) { this.selected = -1; this.emit({ t: 'deselect' }); }
      }
    }
  }

  handleKey(key) {
    if (key === 'Escape') {
      if (this.overlay) { this.overlay = null; return; }
      this.selected = -1; return;
    }
    if (this.screen === 'title' && (key === 'Enter' || key === ' ')) { this.start(); return; }
    if (this.screen === 'over' && (key === 'Enter' || key === ' ')) { this.start(); return; }
    if (this.overlay) return;
    if (this.screen === 'combat' && this.combat) {
      const hand = this.visibleHand();
      const c = this.combat;
      if (/^[0-9]$/.test(key)) {
        const i = key === '0' ? 9 : parseInt(key, 10) - 1;
        if (hand[i]) {
          if (this.selected === hand[i].uid) { const pos = this.selectedPos(); this.tryPlay(hand[i].uid, c.marked, pos.x, pos.y, 0); }
          else { this.selected = hand[i].uid; this.emit({ t: 'select', uid: this.selected }); }
        }
        return;
      }
      if ((key === ' ' || key === 'Enter') && this.selected >= 0) { const pos = this.selectedPos(); this.tryPlay(this.selected, c.marked, pos.x, pos.y, 0); return; }
      if (key === 'Tab' || key === 'ArrowRight' || key === 'ArrowLeft') {
        const alive = c.alive();
        if (alive.length) {
          const cur = alive.findIndex((e) => e.slot === c.marked);
          const d = key === 'ArrowLeft' ? -1 : 1;
          c.marked = alive[(cur + d + alive.length) % alive.length].slot;
          this.emit({ t: 'mark', idx: c.marked });
        }
        return;
      }
      if (key === 'e' || key === 'E') { this.endTurn(); return; }
    }
    if (key === 'd' || key === 'D') { if (this.run && this.screen !== 'title') { this.openDeck('view'); return; } }
    // other rooms: number keys press their choices in order, Enter the main button
    if (this.screen !== 'combat' && !this.busy()) {
      const ws = this.widgets().filter((w) => w.enabled !== false && (w.kind === 'node' ? this.run.available().includes(w.node) : /^(reward|opt|rest|anneal|shopcard|shoprelic)/.test(w.id)));
      if (this.screen === 'map') ws.sort((a, b) => a.x + a.y * 0.001 - (b.x + b.y * 0.001));
      if (/^[1-9]$/.test(key)) { const w = ws[parseInt(key, 10) - 1]; if (w) { this.emit({ t: 'press', id: w.id }); w.action(); } return; }
      if (key === 'Enter' || key === ' ') {
        const main = this.widgets().find((w) => w.enabled !== false && ['continue', 'leave', 'skip', 'open', 'again'].includes(w.id));
        if (main) { this.emit({ t: 'press', id: main.id }); main.action(); }
      }
    }
  }

  widgetAt(x, y) {
    const ws = this.widgets();
    for (let i = ws.length - 1; i >= 0; i--) if (inRect(ws[i], x, y)) return ws[i];
    return null;
  }

  displayEnemies() {
    const c = this.combat;
    if (!c) return [];
    return c.enemies.filter((e) => e.alive || (this.deathTimes && this.deathTimes[e.uid] && this.time - this.deathTimes[e.uid] < 1.2) || (e.alive === false && this.pendingDeath(e)));
  }

  pendingDeath(e) {
    // keep a dead enemy on stage until its death event has played
    for (const ev of this.fxq) if (ev.t === 'die' && ev.idx === e.slot && ev.at > this.time - 1.0) return true;
    return false;
  }

  enemyAt(x, y) {
    const list = this.displayEnemies().filter((e) => e.alive);
    const rects = enemyRects(this.layout, this.displayEnemies());
    const disp = this.displayEnemies();
    for (let i = 0; i < disp.length; i++) {
      if (!disp[i].alive) continue;
      const r = rects[i];
      if (inRect(r, x, y, 10)) return disp[i].slot;
    }
    void list;
    return -1;
  }

  dragCardPos() {
    const L = this.layout;
    const touch = this.g.type === 'touch';
    return { x: this.g.x, y: this.g.y - (touch ? L.card.h * 0.55 : 0) };
  }

  selectedPos() {
    const L = this.layout;
    const hand = this.visibleHand();
    const i = hand.findIndex((h) => h.uid === this.selected);
    const slots = handSlots(L, hand.length);
    if (i < 0 || !slots[i]) return { x: L.W / 2, y: L.handTop };
    return { x: slots[i].x, y: L.handTop - L.card.h * 0.3 };
  }

  // ---------------- tick ----------------
  step(seconds) {
    const n = Math.max(0, Math.round(seconds / TICK));
    for (let i = 0; i < n; i++) this.tick(TICK);
  }

  tick(dt) {
    this.time += dt;
    while (this.inputQ.length) this.handleInput(this.inputQ.shift());
    // timeline
    if (this.seq.length) {
      this.seq[0].d -= dt;
      let guard = 0;
      while (this.seq.length && this.seq[0].d <= 0 && guard++ < 20) {
        const it = this.seq.shift();
        const carry = it.d;
        it.fn();
        if (this.seq.length) this.seq[0].d += carry;
      }
    }
    // flights finish
    for (let i = this.flying.length - 1; i >= 0; i--) if (this.time - this.flying[i].t0 > FLIGHT + 0.05) this.flying.splice(i, 1);
    if (this.botOn) this.bot.tick(dt);
  }

  state() {
    const r = this.run, c = this.combat;
    const phase = this.screen === 'title' ? 'title' : this.screen === 'over' ? 'over' : 'play';
    const s = {
      phase, time: +this.time.toFixed(3), score: r ? r.score() : 0, over: this.screen === 'over',
      screen: this.screen, best: this.best, runs: this.runs, wins: this.wins, losses: this.losses,
    };
    if (r) Object.assign(s, { floor: r.floor, hp: r.hp, maxHp: r.maxHp, gold: r.gold, deck: r.deck.length, relics: r.relics.slice(), kills: r.stats.kills, radiances: r.stats.radiances, blends: r.stats.blends, runTime: +(this.time - this.runStart).toFixed(1) });
    if (c) {
      Object.assign(s, {
        turn: c.turn, hp: c.player.hp, ward: c.player.ward, light: c.player.light, hand: c.hand.map((h) => h.id),
        window: c.window.map((w) => w.color).join(''),
        enemies: c.enemies.filter((e) => e.alive).map((e) => ({ id: e.id, hp: e.hp, intent: e.intent })),
      });
    }
    if (this.endInfo) s.result = this.endInfo;
    return s;
  }
}

// ---------------- screen layouts shared by widgets, drawing and the bot ----------------
export function mapArea(L) {
  const u = L.u;
  const top = L.top.y + L.top.h + (L.mode === 'wide' ? 4 : L.mode === 'portrait' ? 40 : 40 * u);
  const bottom = L.inner.y + L.inner.h - (L.mode === 'wide' ? 8 : L.mode === 'portrait' ? 64 : 40);
  return { x: L.inner.x + 10, y: top, w: L.inner.w - 20, h: bottom - top };
}

export function mapNodePositions(L, run) {
  const nodes = run.map.nodes;
  const out = [];
  const area = mapArea(L);
  const vertical = L.mode === 'portrait';
  const rows = run.map.rows + 1;
  const r = Math.max(20, Math.min(28 * L.u, (vertical ? area.h / rows : area.w / rows) * 0.34, (vertical ? area.w / run.map.cols : area.h / run.map.cols) * 0.36));
  for (const n of nodes) {
    let x, y;
    if (vertical) {
      const ry = (n.row + 0.5) / rows;
      y = area.y + area.h - ry * area.h + n.jy * (area.h / rows) * 0.5;
      x = area.x + ((n.col + 0.5) / run.map.cols) * area.w + n.jx * (area.w / run.map.cols) * 0.6;
      if (n.type === 'boss') { x = area.x + area.w / 2; y = area.y + area.h / rows * 0.5 + 6; }
    } else {
      const rx = (n.row + 0.5) / rows;
      x = area.x + rx * area.w + n.jy * (area.w / rows) * 0.4;
      y = area.y + ((n.col + 0.5) / run.map.cols) * area.h + n.jx * (area.h / run.map.cols) * 0.5;
      if (n.type === 'boss') { y = area.y + area.h / 2; x = area.x + area.w - area.w / rows * 0.5; }
    }
    out.push({ id: n.id, x, y, r: n.type === 'boss' ? r * 1.6 : r, type: n.type, row: n.row, node: n });
  }
  return out;
}

export function rewardLayout(L) {
  const u = L.u;
  const n = 3;
  let cw = L.mode === 'portrait' ? Math.min(118 * u, (L.inner.w - 32) / 3.15) : L.mode === 'wide' ? 128 * u : 190 * u;
  let ch = cw * 1.42;
  const maxH = L.inner.h * (L.mode === 'wide' ? 0.58 : 0.5);
  if (ch > maxH) { ch = maxH; cw = ch / 1.42; }
  const gap = cw * 0.12;
  const total = n * cw + (n - 1) * gap;
  const x0 = L.W / 2 - total / 2;
  const y = L.mode === 'wide' ? L.top.y + L.top.h + 46 * u : L.H * 0.3;
  const cards = [];
  for (let i = 0; i < n; i++) cards.push({ x: x0 + i * (cw + gap), y, w: cw, h: ch });
  const skip = { x: L.W / 2 - 80 * u, y: y + ch + 26 * u, w: 160 * u, h: 50 * u };
  return { cards, skip, titleY: y - 40 * u };
}

export function shopLayout(L) {
  const u = L.u;
  const portrait = L.mode === 'portrait';
  const top = L.top.y + L.top.h + (portrait ? 40 : 34) * u;
  const cards = [], relics = [];
  let cw;
  if (portrait) {
    cw = Math.min(100 * u, (L.inner.w - 40) / 3.2);
    const ch = cw * 1.42;
    const gap = cw * 0.1;
    const row1 = 3, row2 = 2;
    const tot1 = row1 * cw + (row1 - 1) * gap;
    for (let i = 0; i < row1; i++) cards.push({ x: L.W / 2 - tot1 / 2 + i * (cw + gap), y: top, w: cw, h: ch });
    const tot2 = row2 * cw + (row2 - 1) * gap;
    for (let i = 0; i < row2; i++) cards.push({ x: L.W / 2 - tot2 / 2 + i * (cw + gap), y: top + ch + 62 * u, w: cw, h: ch });
    const ry = top + 2 * ch + 62 * u + 60 * u;
    const rs = 64 * u;
    for (let i = 0; i < 2; i++) relics.push({ x: L.W / 2 - rs * 1.6 + i * rs * 1.2 - (i ? 0 : 0) + (i ? rs * 0.2 : 0), y: ry, w: rs, h: rs });
    const remove = { x: L.W / 2 + rs * 0.9, y: ry, w: 120 * u, h: rs };
    relics[0].x = L.W / 2 - rs * 2.4; relics[1].x = L.W / 2 - rs * 1.1;
    const leave = { x: L.W / 2 - 70 * u, y: L.H - L.safe.b - 66 * u, w: 140 * u, h: 50 * u };
    return { cards, relics, remove, leave, titleY: top - 30 * u };
  }
  cw = L.mode === 'wide' ? 84 * u : 140 * u;
  const ch = cw * 1.42;
  const gap = cw * 0.14;
  const n = 5;
  const tot = n * cw + (n - 1) * gap;
  const x0 = L.W / 2 - tot / 2 - (L.mode === 'wide' ? 70 * u : 100 * u);
  for (let i = 0; i < n; i++) cards.push({ x: x0 + i * (cw + gap), y: top + 6 * u, w: cw, h: ch });
  const rs = L.mode === 'wide' ? 56 * u : 84 * u;
  const rx = x0 + tot + 36 * u;
  relics.push({ x: rx, y: top + 6 * u, w: rs, h: rs });
  relics.push({ x: rx + rs + 16 * u, y: top + 6 * u, w: rs, h: rs });
  const remove = { x: rx, y: top + rs + 40 * u, w: rs * 2 + 16 * u, h: 52 * u };
  const leave = { x: L.W / 2 - 70 * u, y: L.H - L.safe.b - 62 * u, w: 140 * u, h: 50 * u };
  return { cards, relics, remove, leave, titleY: top - 26 * u };
}

export function eventLayout(L, nOpt) {
  const u = L.u;
  const portrait = L.mode === 'portrait';
  const w = Math.min(L.inner.w - 32, 520 * u);
  const art = portrait
    ? { x: L.W / 2 - 110 * u, y: L.top.y + L.top.h + 16 * u, w: 220 * u, h: 220 * u }
    : { x: L.W / 2 - w / 2 - (L.mode === 'wide' ? 10 : 40) * u, y: L.top.y + L.top.h + 14 * u, w: (L.mode === 'wide' ? 170 : 300) * u, h: (L.mode === 'wide' ? 170 : 300) * u };
  const textBox = portrait
    ? { x: L.W / 2 - w / 2, y: art.y + art.h + 12 * u, w, h: 110 * u }
    : { x: art.x + art.w + 20 * u, y: art.y, w: Math.min(L.inner.w - (art.x + art.w + 20 * u) - 20, 420 * u), h: art.h * 0.5 };
  const options = [];
  const bh = 58 * u;
  const ox = portrait ? L.W / 2 - w / 2 : textBox.x;
  const ow = portrait ? w : textBox.w;
  let oy = portrait ? textBox.y + textBox.h + 8 * u : textBox.y + textBox.h + 8 * u;
  for (let i = 0; i < nOpt; i++) { options.push({ x: ox, y: oy, w: ow, h: bh }); oy += bh + 10 * u; }
  return { art, textBox, options };
}

export function restLayout(L) {
  const u = L.u;
  const w = Math.min(160 * u, (L.inner.w - 48) / 2);
  const h = 100 * u;
  const y = L.mode === 'wide' ? L.H * 0.56 : L.H * 0.62;
  return { a: { x: L.W / 2 - w - 8 * u, y, w, h }, b: { x: L.W / 2 + 8 * u, y, w, h }, art: { x: L.W / 2, y: L.H * (L.mode === 'wide' ? 0.33 : 0.36) } };
}

export function deckGrid(L, count, scroll) {
  const u = L.u;
  const top = L.top.y + L.top.h + 40 * u;
  const bottom = L.H - L.safe.b - 76 * u;
  const cols = L.mode === 'portrait' ? 3 : L.mode === 'wide' ? 6 : 6;
  const pad = 10 * u;
  const cw = Math.min((L.inner.w - pad * (cols + 1)) / cols, L.mode === 'desktop' ? 150 * u : 999);
  const ch = cw * 1.42;
  const totalW = cols * cw + (cols - 1) * pad;
  const x0 = L.W / 2 - totalW / 2;
  const rows = Math.ceil(count / cols);
  const contentH = rows * (ch + pad);
  const maxScroll = Math.max(0, contentH - (bottom - top));
  const s = Math.min(scroll, maxScroll);
  const cells = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    cells.push({ x: x0 + c * (cw + pad), y: top + r * (ch + pad) - s, w: cw, h: ch });
  }
  return { cells, top, bottom, maxScroll, scroll: s };
}

export { CARDS, RELICS, enemyRects, handSlots };
