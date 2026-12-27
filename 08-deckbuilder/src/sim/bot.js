// A built-in player. It decides like a person would (a short look-ahead over which pane to set next)
// and then acts only through pointer events in the same input queue a person's finger or mouse uses.

import { handSlots, enemyRects } from './layout.js';
import { CARDS, cardStats } from '../data/cards.js';
import { mapNodePositions, rewardLayout, shopLayout, deckGrid } from './game.js';

const PID = 77;

export class Bot {
  constructor(game) {
    this.G = game;
    this.script = [];
    this.st = 0;
    this.wait = 0.4;
    this.colorPref = null;
    this.lastScreen = null;
  }

  // ---- low level: pointer scripts ----
  push(at, ev) { this.script.push({ at, ev }); }
  tap(x, y, delay = 0) {
    this.st = 0;
    this.push(delay, { type: 'move', x, y, id: PID, ptype: 'touch' });
    this.push(delay, { type: 'down', x, y, id: PID, ptype: 'touch' });
    this.push(delay + 0.08, { type: 'up', x, y, id: PID, ptype: 'touch' });
  }
  drag(x0, y0, x1, y1, dur, delay = 0) {
    this.st = 0;
    this.push(delay, { type: 'down', x: x0, y: y0, id: PID, ptype: 'touch' });
    const steps = Math.max(6, Math.round(dur * 40));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      // a gentle arc, the way a thumb moves
      const x = x0 + (x1 - x0) * e + Math.sin(t * Math.PI) * (x1 - x0) * 0.08;
      const y = y0 + (y1 - y0) * e - Math.sin(t * Math.PI) * 12;
      this.push(delay + 0.06 + t * dur, { type: 'move', x, y, id: PID, ptype: 'touch' });
    }
    this.push(delay + 0.1 + dur, { type: 'up', x: x1, y: y1, id: PID, ptype: 'touch' });
  }
  tapWidget(id, delay = 0) {
    const w = this.G.widgets().find((q) => q.id === id);
    if (!w) return false;
    this.tap(w.x + w.w / 2, w.y + w.h / 2, delay);
    return true;
  }

  tick(dt) {
    const G = this.G;
    if (this.script.length) {
      this.st += dt;
      while (this.script.length && this.script[0].at <= this.st) G.pushInput(this.script.shift().ev);
      if (!this.script.length) this.wait = this.gap();
      return;
    }
    if (G.screen !== this.lastScreen) { this.lastScreen = G.screen; this.wait = Math.max(this.wait, 0.5); }
    this.wait -= dt;
    if (this.wait > 0) return;
    if (G.busy() && G.screen !== 'combat') return;
    try { this.decide(); } catch (e) { this.wait = 0.5; if (!this.errLogged) { this.errLogged = true; console.warn('bot', e); } }
  }

  gap() { return 0.14; }

  decide() {
    const G = this.G;
    if (G.overlay) return this.decideOverlay();
    switch (G.screen) {
      case 'title': this.tapWidget('begin'); this.wait = 0.5; return;
      case 'over': this.wait = 2.5; if (G.time - (this.overAt || (this.overAt = G.time)) > 2.0) { this.overAt = 0; this.tapWidget('again'); } return;
      case 'map': return this.decideMap();
      case 'combat': return this.decideCombat();
      case 'reward': return this.decideReward();
      case 'shop': return this.decideShop();
      case 'event': return this.decideEvent();
      case 'rest': return this.decideRest();
      case 'treasure': if (!G.treasure.opened) this.tapWidget('open'); else this.tapWidget('continue'); this.wait = 0.6; return;
    }
  }

  // ---- map ----
  decideMap() {
    const G = this.G, r = G.run;
    if (G.busy()) return;
    const avail = r.available();
    if (!avail.length) return;
    const hpf = r.hp / r.maxHp;
    const score = (n, depth) => {
      let s = 0;
      switch (n.type) {
        case 'fight': s = hpf > 0.35 ? 3 : 1; break;
        case 'elite': s = hpf > 0.7 ? 5 : hpf > 0.5 ? 1 : -6; break;
        case 'rest': s = hpf < 0.5 ? 7 : 2.5; break;
        case 'shop': s = r.gold >= 110 ? 5 : r.gold >= 70 ? 2.5 : 0.5; break;
        case 'event': s = 3; break;
        case 'treasure': s = 5; break;
        case 'boss': s = 0; break;
      }
      if (depth > 0 && n.next.length) s += 0.6 * Math.max(...n.next.map((id) => score(r.node(id), depth - 1)));
      return s;
    };
    let best = avail[0], bs = -1e9;
    for (const id of avail) { const s = score(r.node(id), 2) + G.rng.next() * 0.01; if (s > bs) { bs = s; best = id; } }
    const pos = mapNodePositions(G.layout, r).find((p) => p.id === best);
    this.tap(pos.x, pos.y, 0.25);
    this.wait = 0.6;
  }

  // ---- combat ----
  decideCombat() {
    const G = this.G, c = G.combat;
    if (!c || c.over || G.busy() || !G.canAct()) { this.wait = 0.1; return; }
    if (G.flying.length) { this.wait = 0.05; return; }
    const plan = this.plan(c);
    if (!plan) {
      // nothing worth setting: ring the bell for the enemy turn
      if ((G.fxBusyUntil || 0) > G.time + 0.05) { this.wait = 0.05; return; }
      this.tapWidget('end', 0.1);
      this.wait = 0.4;
      return;
    }
    const L = G.layout;
    const hand = c.hand;
    const slots = handSlots(L, hand.length);
    const hi = hand.findIndex((h) => h.uid === plan.uid);
    const s = slots[hi];
    let tx, ty;
    const disp = G.displayEnemies();
    const rects = enemyRects(L, disp);
    const di = disp.findIndex((e) => e.slot === plan.target);
    if (plan.needsTarget && di >= 0) { tx = rects[di].cx; ty = rects[di].y + rects[di].h * 0.5; }
    else { const sl = L.lancet.slots[Math.min(4, c.window.length)]; tx = sl.x + sl.w / 2; ty = (L.lancet.y + L.lancet.h + L.playLine) * 0.5; }
    // grab the visible part of the card
    const gx = s.x - (hi < hand.length - 1 ? s.step * 0.3 : 0);
    const gy = Math.min(L.H - 8, L.handTop + L.card.h * 0.22);
    this.drag(gx, gy, tx, ty, 0.3, 0.05);
  }

  plan(c) {
    const hand = c.hand;
    if (!hand.length) return null;
    const baseScore = this.evaluate(c);
    const K = 7, D = 4;
    let beam = [{ s: c, first: null, score: baseScore }];
    let best = { score: baseScore + 0.5, first: null };
    for (let d = 0; d < D; d++) {
      const next = [];
      for (const node of beam) {
        const st = node.s;
        if (st.over) continue;
        const seen = new Set();
        for (let i = 0; i < st.hand.length; i++) {
          const inst = st.hand[i];
          if (!st.canPlay(i)) continue;
          const key = inst.id + (inst.up ? '+' : '');
          const cs = cardStats(inst);
          const targets = cs.target ? st.enemies.filter((e) => e.alive).map((e) => e.slot) : [st.marked];
          for (const t of targets) {
            const k2 = key + ':' + t;
            if (seen.has(k2)) continue;
            seen.add(k2);
            const s2 = st.clone();
            s2.playCard(i, t);
            const sc = this.evaluate(s2);
            const first = node.first || { uid: inst.uid, target: t, needsTarget: cs.target && st.enemies.filter((e) => e.alive).length > 1 };
            next.push({ s: s2, first, score: sc });
            if (sc > best.score) best = { score: sc, first };
          }
        }
      }
      if (!next.length) break;
      next.sort((a, b) => b.score - a.score);
      beam = next.slice(0, K);
    }
    return best.first;
  }

  evaluate(c) {
    const p = c.player;
    let s = 0;
    if (c.lost) return -10000;
    if (c.won) return 10000 + p.hp * 3;
    let incoming = 0;
    for (const e of c.enemies) {
      if (!e.alive) { s += 30 + e.maxHp * 0.6; continue; }
      s -= e.hp * 1.0;
      s -= e.ward * 0.35;
      const ivyTotal = (e.ivy * (e.ivy + 1)) / 2;
      s += Math.min(ivyTotal, e.hp) * 0.55;
      s += e.crack * 2.5;
      const m = e.def.moves[e.intent];
      if (m && m.dmg) {
        let amt = m.dmg + (m.grows ? e.grow : 0) + e.temper;
        if (e.dim > 0) amt *= 0.75;
        if (p.crack > 0) amt *= 1.5;
        incoming += Math.floor(amt) * (m.hits || 1);
        if (e.dim > 0) s += 2;
      }
      if (e.def.boss) s -= e.hp * 0.2;
    }
    const lowHp = p.hp < p.maxHp * 0.4;
    const unblocked = Math.max(0, incoming - p.ward);
    s -= unblocked * (lowHp ? 1.7 : 1.15);
    if (unblocked >= p.hp) s -= 400;
    s += Math.min(p.ward, incoming) * 0.05 + Math.max(0, p.ward - incoming) * (p.powers.vigil ? 0.4 : 0.06);
    s += p.hp * 1.0;
    s += (c.pendingDraws || 0) * 2.2;
    s += p.light * 0.35;
    s += p.temper * 3.5 + p.thorns * 1.6;
    const pw = p.powers;
    s += (pw.lantern || 0) * 7 + (pw.wild || 0) * 6 + (pw.vigil ? 5 : 0) + (pw.bastion || 0) * 1.5 + (pw.kindle || 0) * 4 + (pw.moss || 0) * 1.5;
    if (c.deepenNext) s += 2;
    if (c.leaf) s += 3;
    // a window close to Radiance is worth something
    const need = c.slotsNeeded();
    if (c.window.length > 0 && p.shade === 0) s += (c.window.length / need) * c.colorsInWindow() * 1.2;
    return s;
  }

  // ---- rewards and shops ----
  cardScore(id) {
    const G = this.G, r = G.run;
    const d = CARDS[id];
    if (!d || d.type === 'status') return -10;
    const counts = { R: 0, C: 0, A: 0, V: 0, X: 0 };
    for (const c of r.deck) if (CARDS[c.id].rarity !== 'S') counts[CARDS[c.id].color]++;
    let s = { C: 3, U: 4.5, R: 6, S: 0 }[d.rarity] || 3;
    s += counts[d.color] * 0.9;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (r.deck.length > 14 && counts[d.color] === 0 && top[0][1] >= 2) s -= 2.5;
    const strong = { r_hammer: 2, r_temper: 2, r_rose: 3, a_insight: 1.5, a_halo: 1.5, a_lantern: 2.5, a_flare: 2, v_wild: 3, v_creep: 1.5, c_bulwark: 1, c_frozen: 2, a_kindle: 1, x_clear: 1.5, r_storm: 1.5, v_root: 1, c_vigil: 1, r_twin: 1, a_dawn: 1 };
    s += strong[id] || 0;
    if (d.type === 'power' && r.deck.filter((c) => CARDS[c.id].type === 'power').length >= 3) s -= 3;
    return s;
  }

  decideReward() {
    const G = this.G, rw = G.reward;
    if (!rw || rw.picked) return;
    let best = -1, bs = G.run.deck.length > 20 ? 6.5 : 3.5;
    rw.cards.forEach((id, i) => { const s = this.cardScore(id); if (s > bs) { bs = s; best = i; } });
    const rl = rewardLayout(G.layout);
    if (best >= 0) { const c = rl.cards[best]; this.tap(c.x + c.w / 2, c.y + c.h / 2, 0.5); }
    else this.tapWidget('skip', 0.5);
    this.wait = 0.8;
  }

  decideShop() {
    const G = this.G, sh = G.shop, r = G.run;
    const sl = shopLayout(G.layout);
    const starters = r.deck.filter((c) => c.id === 's_soot' || c.id === 'r_shard' || c.id === 'c_shard');
    if (!sh.removed && r.gold >= sh.removePrice && starters.length && !this.triedRemove) {
      this.triedRemove = true;
      this.tapWidget('remove', 0.3);
      this.wait = 0.5;
      return;
    }
    let best = -1, bs = 6;
    sh.cards.forEach((it, i) => { if (!it.sold && it.price <= r.gold) { const s = this.cardScore(it.id) - it.price / 40; if (s > bs) { bs = s; best = i; } } });
    if (best >= 0) {
      const c = sl.cards[best];
      if (G.shopSel !== best) this.tap(c.x + c.w / 2, c.y + c.h / 2, 0.3);
      else this.tap(c.x + c.w / 2, c.y + c.h / 2, 0.3);
      this.wait = 0.4;
      return;
    }
    const ri = sh.relics.findIndex((it) => !it.sold && it.price <= r.gold);
    if (ri >= 0) { const c = sl.relics[ri]; this.tap(c.x + c.w / 2, c.y + c.h / 2, 0.3); this.wait = 0.5; return; }
    this.triedRemove = false;
    this.tapWidget('leave', 0.4);
    this.wait = 0.8;
  }

  decideOverlay() {
    const G = this.G, o = G.overlay;
    if (o.purpose === 'view') { this.tapWidget('close', 0.3); this.wait = 0.5; return; }
    const list = G.deckList();
    let idx = -1;
    if (o.purpose === 'remove') {
      const order = ['s_soot', 'r_shard', 'c_shard', 'a_shard', 'v_shard'];
      for (const id of order) { idx = list.findIndex((c) => c.id === id); if (idx >= 0) break; }
      if (idx < 0) idx = 0;
    } else {
      let bs = -1e9;
      list.forEach((c, i) => {
        const d = CARDS[c.id];
        const s = (d.rarity === 'S' ? 0 : 3) + (d.type === 'power' ? 2 : 0) + (d.type === 'attack' ? 1 : 0) + (d.rarity === 'R' ? 2 : 0);
        if (s > bs) { bs = s; idx = i; }
      });
    }
    if (idx < 0 || !list.length) { this.tapWidget('close', 0.3); this.wait = 0.5; return; }
    if (o.sel === idx) { this.tapWidget('confirm', 0.3); this.wait = 0.6; return; }
    const g = deckGrid(G.layout, list.length, o.scroll);
    const cell = g.cells[idx];
    if (cell.y < g.top || cell.y + cell.h > g.bottom) {
      this.push(0, { type: 'wheel', dy: cell.y - g.top - 10, x: G.layout.W / 2, y: G.layout.H / 2, id: PID });
      this.st = 0;
      return;
    }
    this.tap(cell.x + cell.w / 2, cell.y + cell.h / 2, 0.3);
    this.wait = 0.4;
  }

  decideEvent() {
    const G = this.G, ev = G.event, r = G.run;
    if (ev.result) { this.tapWidget('continue', 0.9); this.wait = 1; return; }
    const id = ev.def.id;
    const hpf = r.hp / r.maxHp;
    let pick = 0;
    if (id === 'font') pick = hpf < 0.8 ? 0 : 1;
    else if (id === 'ghost') pick = hpf > 0.45 ? 0 : 1;
    else if (id === 'medallion') pick = 0;
    else if (id === 'moths') pick = r.gold >= 30 ? 1 : hpf > 0.4 ? 0 : 1;
    else if (id === 'mirror') pick = hpf > 0.5 ? 0 : 1;
    else if (id === 'bell') pick = hpf < 0.5 ? 1 : 0;
    else if (id === 'pilgrim') pick = 0;
    const opt = ev.def.options[pick];
    if (opt.needGold && r.gold < opt.needGold) pick = 1 - pick;
    this.tapWidget('opt' + pick, 0.8);
    this.wait = 0.6;
  }

  decideRest() {
    const G = this.G, r = G.run;
    if (G.restDone) return;
    if (r.hp < r.maxHp * 0.6) this.tapWidget('rest', 0.5); else this.tapWidget('anneal', 0.5);
    this.wait = 0.6;
  }
}
