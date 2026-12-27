// Staged moments for the review pictures: hero, action, peak, end (and title).

import { WALL_H } from './sim/world.js';

function fresh(game, hud, layout) {
  game.bot.setOn(false);
  // the bot's own timers too, so a staged moment does not depend on what ran before it
  Object.assign(game.bot, { strafe: 1, strafeT: 0, target: null, part: -1, retarget: 0, stuckT: 0, lastX: 0, lastZ: 0, noiseX: 0, noiseY: 0, noiseT: 0, slideCd: 2, jumpCd: 1, dodgeCd: 0, wantWeapon: 0, weaponCd: 0, holdLance: false, goalX: 0, goalZ: 0, mode: 'fight' });
  game.enemies.frozen = false;
  game.startRun();
  hud.onStart(); hud.bannerT = 0; // staged moments are mid fight: no wave title over them
  game.world.setLayoutNow(layout);
  game.enemies.reset(); game.projectiles.reset(); game.pickups.reset();
  game.director.state = 'scene';
  game.director.wave = Math.min(game.director.wave, 4);
}

function face(p, x, y, z) {
  const dx = x - p.x, dz = z - p.z, dy = y - (p.y + p.eye);
  p.yaw = Math.atan2(-dx, -dz);
  p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

// staged moments replay the same way every time: the game's dice are seeded from the scene's name
const realRandom = Math.random;
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const SCENE_SEED = { action: 4 };

export function stageScene(name, game, view, hud) {
  const p = game.player, en = game.enemies, ar = game.arsenal;
  hud.clean = false;
  let h = SCENE_SEED[name] || 0;
  if (!h) for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  Math.random = name === 'title' ? realRandom : seeded(h);
  if (name === 'title') {
    game.bot.setOn(false);
    game.resetRun(); game.phase = 'title';
    hud.showTitle();
    return;
  }
  if (name === 'hero') {
    fresh(game, hud, 2);
    game.director.wave = 2;
    p.x = 3.2; p.y = 0; p.z = 12.5; p.vx = p.vy = p.vz = 0;
    const w = en.spawn('welder', 2.4, 0, 7.4);
    const s = en.spawn('smelter', -4.5, 0, -1.5);
    const h = en.spawn('hornet', 6.5, 4.6, 3.5); h.hoverY = 4.6;
    const t1 = en.spawn('tick', -1.2, 0, 9.0);
    const t2 = en.spawn('tick', 4.8, 0, 6.2);
    for (const e of en.list) { e.state = 'move'; e.t = 0; e.vy = 0; }
    w.yaw = Math.atan2(p.x - w.x, p.z - w.z); w.state = 'windup'; w.glow = 1;
    s.yaw = Math.atan2(p.x - s.x, p.z - s.z) + 0.5;
    t1.yaw = Math.atan2(p.x - t1.x, p.z - t1.z); t2.yaw = Math.atan2(p.x - t2.x, p.z - t2.z);
    ar.cur = ar.want = 1;
    ar.st[1].heat = 0.55;
    face(p, 2.2, 1.25, 6.0);
    p.yaw += 0.12;
    en.frozen = true;
    for (let i = 0; i < 40; i++) game.tick(1 / 60);
    face(p, 2.2, 1.2, 6.0); p.yaw += 0.1;
    // a shot in flight: the cannon has just fired
    game.input.fire = true;
    for (let i = 0; i < 2; i++) game.tick(1 / 60);
    game.input.fire = false;
    for (const e of en.list) e.flash.fill(0);
    face(p, 2.2, 1.2, 6.0); p.yaw += 0.1;
    return;
  }
  if (name === 'action') {
    fresh(game, hud, 1);
    game.director.wave = 1;
    game.director.state = 'fight';
    game.director.queue = ['tick', 'hornet', 'welder', 'tick'];
    p.x = 0; p.z = 10;
    en.spawn('welder', -3, 0, 2);
    en.spawn('tick', 3, 0, 3);
    en.spawn('tick', 5, 0, 1);
    const h = en.spawn('hornet', 0, 5, -2); h.hoverY = 4.5;
    en.spawn('hornet', -6, 5.5, 0);
    game.bot.setOn(true);
    for (let i = 0; i < 60 * 4; i++) { game.tick(1 / 60); if (p.temp > 60) p.temp = 40; }
    return;
  }
  if (name === 'peak') {
    fresh(game, hud, 5);
    game.director.wave = 5; game.director.state = 'fight';
    p.x = 0; p.z = 12;
    const b = game.bossCtl;
    game.boss = b.spawn();
    const e = game.boss;
    // skip the descent, break three vents, leave one
    b.t = 6; e.intro = false; e.y = 9.2;
    for (let k = 0; k < 4; k++) {
      const gname = 'vent' + k;
      if (k === 3) continue;
      e.groups[gname].alive = false; e.groups[gname].hp = -1;
      for (let i = 0; i < e.n; i++) if (e.T.parts[i].group === gname) e.attached[i] = 0;
    }
    b.toPhase2(e);
    game.bot.setOn(true);
    for (let i = 0; i < 60 * 3.2; i++) { game.tick(1 / 60); if (p.temp > 50) p.temp = 30; }
    b.beamOn = true; b.beamT = 0.5;
    for (let i = 0; i < 30; i++) { game.tick(1 / 60); if (p.temp > 50) p.temp = 30; }
    return;
  }
  if (name === 'reveal') {
    // for the film: the hall seen across the open slag channels as the big machines come in out of the light
    // (no crawlers: they would be on the camera before it has finished looking)
    fresh(game, hud, 2);
    game.director.wave = 3;
    p.x = 1.2; p.y = 0; p.z = 15.2; p.vx = p.vy = p.vz = 0;
    en.spawn('welder', -2.2, 0, 3.6);
    en.spawn('smelter', 5.0, 0, -4.0);
    en.spawn('lancer', -6.5, 0, -8.0);
    const h1 = en.spawn('hornet', 0.4, 6.2, 1.5); h1.hoverY = 6.2;
    const h2 = en.spawn('hornet', -5.5, 7.0, -3.0); h2.hoverY = 7.0;
    for (const e of en.list) { e.state = 'move'; e.t = 0; e.vy = 0; e.yaw = Math.atan2(p.x - e.x, p.z - e.z); }
    ar.cur = ar.want = 1;
    face(p, 0, 2.2, 0);
    en.frozen = true;
    for (let i = 0; i < 30; i++) game.tick(1 / 60);
    face(p, 0, 2.2, 0);
    return;
  }
  if (name.startsWith('beauty')) { beauty(name, game, hud); return; }
  if (name === 'end') {
    fresh(game, hud, 5);
    game.director.wave = 5;
    game.playTime = 287.4;
    game.score = 48620;
    Object.assign(game.stats, { kills: 74, parts: 213, shots: 1880, hits: 1205, taken: 412, maxTemp: 91, pickups: 22 });
    game.endRun('win');
    game.overT = 5;
    for (let i = 0; i < 20; i++) game.tick(1 / 60);
    return;
  }
}

// Store screenshot moments: real fights staged with the machines held for a beat, then released, so play goes on
// from the frame. Each sets the hall layout, the player, the gun and the machines' poses.
function settle(game, n) { for (let i = 0; i < n; i++) game.tick(1 / 60); }
function shoot(game, n) { game.input.fire = true; settle(game, n); game.input.fire = false; }
function beauty(name, game, hud) {
  stageBeauty(name, game, hud);
  hud.bannerT = 0;
  hud.clean = true;
}
function stageBeauty(name, game, hud) {
  const p = game.player, en = game.enemies, ar = game.arsenal;
  const at = (type, x, y, z, yawTo) => {
    const e = en.spawn(type, x, y, z);
    e.state = 'move'; e.t = 0; e.vy = 0;
    if (yawTo) e.yaw = Math.atan2(p.x - e.x, p.z - e.z) + (yawTo === true ? 0 : yawTo);
    return e;
  };
  if (name === 'beauty1') {
    // hornets in the light that falls down the turbine shaft
    fresh(game, hud, 0); game.director.wave = 2;
    p.x = 0.6; p.y = 0; p.z = 9.6;
    const hs = [[-3.9, 6.3, 3.4], [3.3, 7.4, 1.6], [0.5, 4.8, 5.6]].map(([x, y, z]) => { const h = at('hornet', x, y, z, true); h.hoverY = y; return h; });
    ar.cur = ar.want = 0;
    face(p, 0.2, 5.8, 4.2);
    en.frozen = true;
    settle(game, 40);
    face(p, 0.2, 5.8, 4.2);
    shoot(game, 5);
    for (const e of en.list) e.flash.fill(0);
    hs[0].glow = 1;
    en.frozen = false;
    return;
  }
  if (name === 'beauty2') {
    // close on a smelter at the pit's edge: the lance has torn its armour plate off, the hull smokes and spits
    fresh(game, hud, 1); game.director.wave = 3;
    p.x = -5.9; p.y = 0; p.z = -1.1;
    const s = at('smelter', -8.0, 0, -4.0, 0.3);
    ar.cur = ar.want = 2; ar.st[2].heat = 0.5;
    face(p, -7.7, 1.45, -3.3);
    en.frozen = true;
    settle(game, 30);
    en.breakGroup(s, 'plate0', 0, 0, -1);
    s.hp = s.maxHp * 0.45;
    settle(game, 70);
    face(p, -7.7, 1.45, -3.3);
    for (const e of en.list) e.flash.fill(0);
    s.glow = 0.6;
    en.frozen = false;
    return;
  }
  if (name === 'beauty3') {
    // the Foundry Heart pours both ladles
    fresh(game, hud, 5); game.director.wave = 5; game.director.state = 'fight';
    p.x = 1.5; p.y = 0; p.z = 14.5;
    const b = game.bossCtl;
    game.boss = b.spawn();
    const e = game.boss;
    b.t = 6; e.intro = false; e.y = 9.2;
    for (let k = 0; k < 3; k++) {
      const gname = 'vent' + k;
      e.groups[gname].alive = false; e.groups[gname].hp = -1;
      for (let i = 0; i < e.n; i++) if (e.T.parts[i].group === gname) e.attached[i] = 0;
    }
    b.toPhase2(e);
    b.armA[0] = 0.6; b.armA[1] = 0.6 + Math.PI;
    b.pourOn = true; b.pourT = 9; b.beamT = -9; b.rainT = 9; b.addsT = 20;
    ar.cur = ar.want = 1; ar.st[1].heat = 0.4;
    face(p, 0, 7.5, 0);
    for (let i = 0; i < 80; i++) { game.tick(1 / 60); p.temp = Math.min(p.temp, 20); face(p, 0, 7.5, 0); }
    return;
  }
  if (name === 'beauty4') {
    // crawlers leap the open slag channel
    fresh(game, hud, 2); game.director.wave = 3;
    p.x = 4.0; p.y = 0; p.z = 13.6;
    at('tick', -2.0, 0, 6.6, true);
    const lp = at('tick', 0.3, 1.3, 9.6, true); lp.state = 'leap'; lp.vy = 2;
    ar.cur = ar.want = 1; ar.st[1].heat = 0.7;
    face(p, 0.2, 0.7, 7.0);
    en.frozen = true;
    settle(game, 40);
    face(p, 0.2, 0.7, 7.0); p.yaw += 0.05;
    shoot(game, 2);
    for (const e of en.list) e.flash.fill(0);
    en.frozen = false;
    return;
  }
  if (name === 'beauty5') {
    // a lancer charges its beam against the cold light of the planet window
    fresh(game, hud, 0); game.director.wave = 4;
    p.x = -7.6; p.y = 0; p.z = 2.0;
    const l = at('lancer', -10.0, 0, -2.6, true); l.state = 'charge'; l.charge = 0.8; l.glow = 1;
    ar.cur = ar.want = 0;
    face(p, -9.6, 2.6, -2.0);
    en.frozen = true;
    settle(game, 40);
    face(p, -9.6, 2.6, -2.0);
    l.state = 'charge'; l.glow = 1;
    en.frozen = false;
    return;
  }
  if (name === 'beauty6') {
    // point blank: a welder with its claw arm shot away keeps coming, lit from the side by the pit, the torn
    // shoulder smoking and spitting
    fresh(game, hud, 0); game.director.wave = 4;
    p.x = -6.9; p.y = 0; p.z = -1.05;
    const w = at('welder', -8.6, 0, -3.0, true); w.glow = 1;
    ar.cur = ar.want = 1; ar.st[1].heat = 0.75;
    face(p, -8.6, 1.25, -3.0); p.yaw -= 0.16;
    en.frozen = true;
    settle(game, 20);
    en.breakGroup(w, 'claw', 0, 0, 1);
    w.hp = w.maxHp * 0.5;
    settle(game, 70);
    face(p, -8.6, 1.25, -3.0); p.yaw -= 0.16;
    for (const e of en.list) e.flash.fill(0);
    en.frozen = false;
    p.temp = 0;
    return;
  }
}
