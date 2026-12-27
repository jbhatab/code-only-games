// Staged moments for pictures: the game set up in a known state through its own rules.

import { handSlots } from './sim/layout.js';
import { CARDS } from './data/cards.js';

function setHand(g, ids) {
  const c = g.combat, r = g.run;
  c.discard.push(...c.hand);
  c.hand.length = 0;
  for (const id of ids) {
    const up = id.endsWith('+');
    const inst = { uid: r.nextUid(), id: up ? id.slice(0, -1) : id, up };
    c.hand.push(inst);
  }
}

function play(g, id, target = 0) {
  const c = g.combat;
  const L = g.layout;
  const i = c.hand.findIndex((h) => h.id === id);
  if (i < 0) return false;
  const s = handSlots(L, c.hand.length)[i];
  c.player.light = Math.max(c.player.light, 3);
  return g.tryPlay(c.hand[i].uid, target, s.x, s.y, s.rot);
}

function fight(g, seed, ids, opts = {}, deckAdds = [], relics = []) {
  g.newRun(seed);
  const r = g.run;
  for (const id of deckAdds) r.addCard(id);
  for (const id of relics) r.relics.push(id);
  r.floor = opts.floor || 6;
  r.hp = opts.hp || 54;
  g.startCombat({ ids, elite: !!opts.elite, boss: !!opts.boss });
  g.step(1.2);
}

export function stageScene(G, name) {
  const g = G;
  g.botOn = false;
  g.tutorial = false;
  g.tutorialFight = false;
  g.overlay = null;
  g.g.mode = null;
  g.selected = -1;
  if (name === 'hero') {
    fight(g, 4242, ['eye'], { boss: true, floor: 10, hp: 48 }, ['r_ember', 'a_halo', 'v_bloom'], ['prism', 'emberlens', 'loupe']);
    const c = g.combat;
    c.enemies[0].hp = 171;
    setHand(g, ['r_ember', 'c_frost', 'a_halo', 'v_creep', 'v_bloom', 'r_twin', 'c_tide']);
    play(g, 'r_ember'); g.step(0.5);
    play(g, 'a_halo'); g.step(0.5);
    play(g, 'v_creep'); g.step(1.6);
    c.player.light = 2;
    // the fourth pane held up to the window: the seam and the Radiance it will make are shown
    const L = g.layout;
    const hand = c.hand;
    const k = hand.findIndex((h) => h.id === 'r_twin');
    const s = handSlots(L, hand.length)[k];
    const sl = L.lancet.slots[3];
    const tx = sl.x + sl.w * 0.5 + 70 * L.u, ty = L.lancet.y + L.lancet.h + 150 * L.u;
    g.pushInput({ type: 'down', x: s.x, y: s.y, id: 9, ptype: 'mouse' });
    for (let j = 1; j <= 10; j++) g.pushInput({ type: 'move', x: s.x + (tx - s.x) * (j / 10), y: s.y + (ty - s.y) * (j / 10), id: 9, ptype: 'mouse' });
    g.step(0.5);
  } else if (name === 'action') {
    fight(g, 777, ['moth', 'serpent', 'sprite'], { floor: 4, hp: 61 }, ['r_ember', 'a_insight', 'v_thorn']);
    const c = g.combat;
    setHand(g, ['r_shard', 'c_shard', 'a_insight', 'v_thorn', 'r_ember', 'c_bulwark']);
    play(g, 'r_shard', 1); g.step(0.5);
    play(g, 'c_shard', 1); g.step(0.5);
    c.player.light = 2;
    play(g, 'a_insight', 1); g.step(0.18);
    // a card held over the window, showing what its seam will do
    const L = g.layout;
    const hand = c.hand;
    const j = hand.findIndex((h) => h.id === 'v_thorn');
    const s = handSlots(L, hand.length)[j];
    const tx = L.W / 2 + L.lancet.w * 0.32, ty = L.lancet.y + L.lancet.h + 70 * L.u;
    g.pushInput({ type: 'down', x: s.x, y: s.y, id: 9, ptype: 'mouse' });
    for (let k = 1; k <= 8; k++) g.pushInput({ type: 'move', x: s.x + (tx - s.x) * (k / 8), y: s.y + (ty - s.y) * (k / 8), id: 9, ptype: 'mouse' });
    g.step(0.12);
  } else if (name === 'peak') {
    fight(g, 919, ['knight'], { elite: true, floor: 7, hp: 44 }, ['r_ember', 'a_halo', 'v_bloom', 'c_frost'], ['rosemed']);
    const c = g.combat;
    c.enemies[0].hp = 70;
    setHand(g, ['r_ember', 'c_frost', 'a_halo', 'v_bloom', 'r_twin', 'a_flare']);
    play(g, 'r_ember'); g.step(0.45);
    play(g, 'c_frost'); g.step(0.45);
    play(g, 'a_halo'); g.step(0.45);
    play(g, 'v_bloom'); g.step(0.45);
    play(g, 'r_twin'); g.step(0.86);
  } else if (name === 'end') {
    g.newRun(31337);
    const r = g.run;
    for (const id of ['r_ember', 'a_halo', 'v_bloom', 'c_frost', 'r_keystone', 'a_kaleido']) r.addCard(id);
    r.relics.push('prism', 'loupe', 'rosemed');
    r.floor = 10;
    r.stats.kills = 27; r.stats.radiances = 19; r.stats.blends = 64;
    r.won = true;
    const score = r.score();
    g.endInfo = { won: true, score, best: Math.max(g.best, score), isBest: score >= g.best, floor: 10, kills: 27, radiances: 19, blends: 64, time: 271, deck: r.deck.length };
    g.screen = 'over';
    g.combat = null;
    g.emit({ t: 'screen', screen: 'over', won: true });
    g.step(1.5);
  } else if (name === 'reward') {
    g.newRun(2024);
    const r = g.run;
    r.floor = 5;
    g.reward = { gold: 14, cards: ['r_ember', 'a_halo', 'v_bloom'], relic: 'loupe', relicTaken: true, picked: false };
    r.gainRelic('loupe');
    g.screen = 'reward';
    g.emit({ t: 'screen', screen: 'reward' });
    g.step(0.8);
  } else if (name === 'shop' || name === 'event' || name === 'rest' || name === 'treasure') {
    g.newRun(name.length * 101);
    g.run.floor = 5;
    g.run.gold = 180;
    g.enterNode({ type: name, row: 5, next: [] });
    g.step(0.8);
  } else if (name === 'deck') {
    g.newRun(99);
    for (const id of ['r_ember', 'a_halo', 'v_bloom', 'c_frost', 'r_keystone', 'a_kaleido', 'v_seed']) g.run.addCard(id);
    g.step(0.3);
    g.openDeck('view');
    g.step(0.6);
  } else if (name.startsWith('gallery')) {
    const sets = [['mite', 'toad', 'moth'], ['serpent', 'wraith', 'hound'], ['sprite', 'briar', 'petal'], ['warden'], ['choir', 'choir', 'choir'], ['knight']];
    const k = Math.max(0, Math.min(sets.length - 1, (parseInt(name.slice(7), 10) || 1) - 1));
    fight(g, 300 + k, sets[k], { floor: 5, hp: 60 });
    g.step(1.0);
  } else if (name === 'defeat') {
    g.newRun(4040);
    const r = g.run;
    r.floor = 6;
    r.stats.kills = 9; r.stats.radiances = 5; r.stats.blends = 23;
    r.lost = true;
    const score = r.score();
    g.endInfo = { won: false, score, best: Math.max(g.best, 2165), isBest: false, floor: 6, kills: 9, radiances: 5, blends: 23, time: 162, deck: r.deck.length };
    g.screen = 'over';
    g.combat = null;
    g.emit({ t: 'screen', screen: 'over', won: false });
    g.step(2.0);
  } else if (name.startsWith('cards')) {
    // every card in the game, in the deck view
    g.newRun(7);
    const r = g.run;
    r.deck.length = 0;
    for (const id of Object.keys(CARDS)) r.addCard(id);
    g.step(0.2);
    g.openDeck('view');
    g.overlay.scroll = (parseInt(name.slice(5), 10) || 0) * g.layout.H * 0.8;
    g.step(0.6);
  } else if (name === 'title') {
    g.screen = 'title';
    g.combat = null;
    g.run = null;
    g.step(0.5);
  } else if (name === 'map') {
    g.newRun(555);
    const r = g.run;
    // a few rooms in, so the path taken shows
    for (let i = 0; i < 3; i++) { const a = r.available(); r.moveTo(a[Math.min(1, a.length - 1)]); }
    g.step(0.6);
  }
  return true;
}
